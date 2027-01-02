import { adaptOffscreenHairTargets } from './offscreen-hair-target-adapter.mjs';
import { adaptVisualAudioQueue } from './visual-audio-queue-adapter.mjs';
import { adaptCombatGpuCpuPerfect } from './combat-gpu-cpu-perfect-adapter.mjs';
import { adaptInkMicroSurface } from './ink-micro-surface-adapter.mjs';
import { adaptHeadgear } from './headgear-adapter.mjs';
import { adaptLobbySlotTransform } from './lobby-slot-transform-adapter.mjs';
import { adaptBotNavigation } from './bot-navigation-adapter.mjs';
import { adaptFirefightTierBudget } from './firefight-tier-budget.mjs';
import { adaptRootHairSpring } from './root-hair-spring-adapter.mjs';
import { adaptCameraFovCache } from './camera-fov-cache-adapter.mjs';
import { adaptMaterialHandoff } from './material-handoff-adapter.mjs';
import { adaptRetargetBranchUpdates } from './retarget-branch-update-adapter.mjs';
import { adaptSquidMotionBinding } from './squid-motion-binding-adapter.mjs';
import { adaptMotionFkHotpath, adaptMotionSampleFkRange } from './motion-fk-hotpath-adapter.mjs';
import { adaptClothDerivativeFlow } from './cloth-derivative-adapter.mjs';
import { adaptInkVolumes } from './ink-volume-adapter.mjs';
import { adaptSettingsUi } from './settings-ui-adapter.mjs';
import { adaptMenuNavigationTimer } from './menu-navigation-timer-adapter.mjs';
import { adaptMuralAtlas } from './mural-atlas-adapter.mjs';
import { adaptBotPaintObservation } from './bot-paint-observation-adapter.mjs';
import { adaptClothingGear } from '../splatoon3/clothing-gear-adapter.mjs';
import { adaptIssue465 } from '../splatoon3/issue-465-adapter.mjs';
import { adaptIssue479 } from '../splatoon3/issue-479-adapter.mjs';
import { adaptIssue481 } from '../splatoon3/issue-481-adapter.mjs';
import { adaptQualityIssue418 } from './issue-418-adapter.mjs';
import { adaptTexlibSource } from './texlib-adapter.mjs';
import { adaptIssue477Source } from '../splatoon3/issue-477-adapter.mjs';
import { adaptBossHit } from './boss-hit-adapter.mjs';
import { adaptTeamSpecialSignal } from './team-special-signal-adapter.mjs';
import { adaptIssue483 } from '../splatoon3/issue-483-adapter.mjs';
import { adaptSlosherEmergeGate } from '../splatoon3/issue-435-adapter.mjs';
import { patchLobbySetShowcase } from './lobby-quality-adapter.mjs';
import { adaptPaintMipmaps } from './issue-190-adapter.mjs';
import { adaptIssue482 } from '../splatoon3/issue-482-adapter.mjs';
import { adaptIssue405 } from '../splatoon3/issue-405-adapter.mjs';
import { adaptIssue484 } from '../splatoon3/issue-484-adapter.mjs';
import { adaptIssue460Source } from '../splatoon3/issue-460-adapter.mjs';
import { adaptIssue427 } from '../splatoon3/issue-427-adapter.mjs';
import { adaptIssue461Source } from './issue-461-sfx-mute.mjs';
import { adaptIssue480Source } from './issue-480-camera-shake-fidelity.mjs';
import { adaptTenacity } from './tenacity-adapter.mjs';
import { adaptFxActorLifetime } from './fx-actor-lifetime-adapter.mjs';
import { adaptHudSnapshots } from './hud-snapshots-adapter.mjs';
import { adaptResultContinuation } from './result-continuation-adapter.mjs';
import { adaptShowcaseShadow } from './showcase-shadow-adapter.mjs';
import { adaptShowcaseAlpha } from './showcase-alpha-adapter.mjs';
import { adaptTeamWipeout } from './team-wipeout-adapter.mjs';
import { adaptSplatlingReticle } from './splatling-reticle-adapter.mjs';
import { adaptPortraitGuard } from './portrait-guard-adapter.mjs';
import { adaptHudAuthority } from './hud-authority-adapter.mjs';
import { adaptS3HudLook } from './s3-hud-look-adapter.mjs';
import { adaptHudIdleLayers } from './hud-idle-layers-adapter.mjs';
import { adaptS3SquidLook } from './s3-squid-look-adapter.mjs';
import { adaptSwimSplash } from './swim-splash-adapter.mjs';
import { adaptWalkPresentation } from './walk-presentation-adapter.mjs';
import { adaptS3FaceLook } from './s3-face-look-adapter.mjs';
import { adaptS3HairLook } from './s3-hair-look-adapter.mjs';
// Build-only quality corrections composed after the gameplay, touch-layout and
// reliability adapters. Upstream inkwave-public/ remains byte-for-byte intact.
import fs from 'node:fs';
import { adaptScreenfxDamageReset } from './screenfx-damage-reset-adapter.mjs';
import { adaptComposerFormat } from './composer-format-adapter.mjs';
import { adaptComposerTarget } from './composer-target-adapter.mjs';
import { adaptScreenfxLensRelease } from './screenfx-lens-release-adapter.mjs';
import { adaptActorWeaponInput } from './actor-weapon-input-adapter.mjs';
import { adaptBotRefillRelease } from './bot-refill-release-adapter.mjs';
import { adaptBotSplatling } from './bot-splatling-adapter.mjs';
import { adaptBotFamilyInput } from './bot-family-input-adapter.mjs';
import { adaptBotEdgeGuard } from './bot-edge-guard-adapter.mjs';
import { adaptFinalMinuteMusic } from './final-minute-music-adapter.mjs';
import { adaptFinalCount } from './final-count-adapter.mjs';
import { adaptTurfLead } from './turf-lead-adapter.mjs';
import { adaptScoreReticle } from './score-reticle-adapter.mjs';
import { adaptMapTeammateStatus } from './map-teammate-status-adapter.mjs';
import { adaptResourceSource } from './resource-adapter.mjs';
import { adaptMedalSource } from './medal-adapter.mjs';
import { adaptAimProfiles } from './aim-profile-adapter.mjs';
import { adaptUiActorLifetime } from './ui-actor-lifetime-adapter.mjs';
import { adaptIdleSource } from './idle-adapter.mjs';
import { adaptPlatformSource } from './platform-adapter.mjs';
import { adaptLandingRigidity } from './landing-rigidity-adapter.mjs';
import { adaptMatchRetainers } from './match-retainer-adapter.mjs';
import { adaptFirstTouch } from './first-touch-source-adapter.mjs';
import { adaptTouchRelayout } from './touch-relayout-adapter.mjs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { adaptMinimapResources } from './minimap-resource-adapter.mjs';
import { adaptLobbyResources } from './lobby-resource-adapter.mjs';
import { adaptFrameOrder } from './frame-order-adapter.mjs';
import { adaptRangeFramePacing } from './range-frame-pacing-adapter.mjs';
import { adaptRefreshAwareDynRes } from './refresh-aware-dynres-adapter.mjs';
import { adaptPaintHotpath } from './paint-hotpath-adapter.mjs';
import { adaptDistanceHotpath } from './distance-hotpath-adapter.mjs';
import { adaptPerfReadout } from './perf-readout-adapter.mjs';
import { adaptFxEmptyPools } from './fx-empty-pools-adapter.mjs';
import { adaptCollisionHotpath } from './collision-hotpath-adapter.mjs';
import { adaptRuntimeFrameScratch } from './runtime-frame-scratch-adapter.mjs';
import { adaptShoeReadTransform } from './shoe-read-transform-adapter.mjs';
import { adaptSceneryBounds } from './scenery-bounds-adapter.mjs';
import { adaptReflSkip } from './refl-skip-adapter.mjs';
import { adaptFinishTape } from './finish-tape-adapter.mjs';
import { adaptAudioListener } from './audio-listener-adapter.mjs';
import { adaptNativeEnvOverdrawSource } from './native-env-overdraw-adapter.mjs';
import { adaptBossWarmRtSource } from './boss-warm-rt-adapter.mjs';

export const QUALITY_ROOT = fileURLToPath(new URL('./', import.meta.url));
const IDENTITY_FILES = [
  'queue-visual-world-20261031-adapter.mjs',
  'queue-ui-audio-20261031-adapter.mjs',
  'viewport-cache.mjs',
  'viewport-cache-adapter.mjs',
  'audit-fixes-20261122-adapter.mjs',
  'reviewed-hotpaths-20261107-adapter.mjs',
  'ink-core-perf-adapter.mjs',
  'ink-core-perf-runtime.mjs',
  'match-load-shader-warm.mjs',
  'queue-weapons-20261031-adapter.mjs',
  // Every copied runtime and reachable composition input has a source identity.
  'bot-paint-device-profile.mjs', 'ink-ripple-presentation.mjs', 'intermediate-tick-budget.mjs', 'distance-offscreen-throttle.mjs', 'kid-shadow-proxy.mjs', 'legacy-minimap-projection.mjs', 'nav-heuristic-adapter.mjs', 'platform-match-watch.mjs', 'platform-ranked-handoff.mjs', 'platform-simulation-debt.mjs', 'prop-atlas-adapter.mjs', 'prop-retention-adapter.mjs', 'queue-bots-20261030-adapter.mjs', 'queue-render-20261030-adapter.mjs', 'queue-ui-audio-20261030-adapter.mjs',
  'pause-modal-lifetime-adapter.mjs',
  'online-async-entry-adapter.mjs',
  'landscape-practice-weapons-adapter.mjs',
  'landscape-gear-native-keys-adapter.mjs',
  'character-visual-stability-adapter.mjs',
  'fx-shader-stability-adapter.mjs',
  'ordered-shader-smoothstep.mjs',
  'shader-program-reflection.mjs',
  'menu-card-layout-adapter.mjs',
  'title-demo-budget-adapter.mjs',
  'title-presentation-adapter.mjs',
  'ui-feedback-20261104-adapter.mjs',
  'landscape-weapon-drawer-adapter.mjs',
  'landscape-home-adapter.mjs',
  'landscape-weapons-adapter.mjs',
  'locker-gear-catalog-adapter.mjs', 'locker-gear-catalog-style.mjs', 'locker-editorial-pose-adapter.mjs',
  'landscape-online-adapter.mjs',
  'landscape-settings-adapter.mjs',
  'offscreen-hair-target-adapter.mjs',
  'queue-extra-world-adapter.mjs',
  'queue-extra-decor-adapter.mjs',
  'queue-ui-20261025-adapter.mjs', 'queue-extra-weapons-fx-adapter.mjs',
  'world-queue-build-adapter.mjs', 'settings-hud-queue-adapter.mjs',
  'character-shadow-batch-adapter.mjs', 'character-shadow-batch.mjs',
  'ink-micro-surface-adapter.mjs',
  'headgear-adapter.mjs', 'headgear/catalog.mjs', 'headgear/lifecycle.mjs', 'headgear/armor-helmet.js', 'headgear/two-line-mesh.js', 'headgear/camo-headphones.js', 'headgear/character-headgear-ink-black-flap-cap.js', 'headgear/face-goggles.js', 'headgear/goldfish-mask.js', 'headgear/samurai-helmet.js', 'headgear/thief-hook.js',
  'view-settings.mjs',
  'material-handoff-adapter.mjs', 'material-handoff.mjs',
  'lobby-slot-transform-adapter.mjs',
  'visual-audio-queue-adapter.mjs',
  'combat-gpu-cpu-perfect-adapter.mjs',
  'reviewed-wave67-gpu-adapter.mjs',
  'render-transfer-optimization-adapter.mjs',
  'input-lens-queue-adapter.mjs',
  'native-env-overdraw-adapter.mjs',
  'exact-vertex-share.mjs',
  'scenery-sector-cull.mjs',
  'native-draw-runs.mjs',
  'two-pass-programs.mjs',
  'program-order.mjs',
  'deferred-programs.mjs',
  'boss-warm-rt-adapter.mjs',
  'camera-fov-cache-adapter.mjs',
  'cloth-derivative-adapter.mjs',
  'retarget-branch-update-adapter.mjs',
  'motion-fk-hotpath-adapter.mjs',
  'motion-kernel.wasm',
  'motion-kernel.mjs',
  'nonwasm-waste-adapter.mjs',
  'gpu-waste-20261218-adapter.mjs', 'char-clearcoat-ibl-adapter.mjs',
  'fitted-kid-geometry-adapter.mjs',
  'fitted-kid-geometry.mjs',
  'source-motion-transport.mjs', 'source-motion-loader.mjs', 'unseen-source-bones.mjs', 'source-motion-transport-adapter.mjs',
  'render-first-adapter.mjs',
  'early-flush-adapter.mjs',
  'ink-shading-lite-adapter.mjs',
  'ink-shading-lite.mjs',
  'squid-motion-binding-adapter.mjs', 'squid-form-ease-adapter.mjs',
  'ink-volume-adapter.mjs', 'ink-volume/vtf.mjs', 'ink-volume/mesh.mjs', 'ink-volume/lod.mjs', 'ink-volume/runtime.mjs', 'ink-volume/pack.mjs', 'ink-volume/roller.mjs', 'ink-volume/recipes.mjs',
  'ink-volume/assets/roller/manifest.json', 'ink-volume/assets/roller/volumes.bin.gz', 'ink-volume/assets/shooter/manifest.json', 'ink-volume/assets/shooter/volumes.bin.gz',
  'ink-volume/assets/hissen-fallback/manifest.json', 'ink-volume/assets/hissen-fallback/volumes.bin.gz',
  'lobby-quality-adapter.mjs', 'first-touch-source-adapter.mjs', 'touch-relayout-adapter.mjs',
  'settings-ui-adapter.mjs', 'ios-paused-menu-gpu-guard.mjs', 'menu-navigation-timer-adapter.mjs', 'static-menu-adapter.mjs', 'locker-stage.mjs',
  'assets/menu/weapon.webp', 'assets/menu/lobby.webp', 'assets/menu/locker.webp',
  ...fs.readdirSync(new URL('./assets/stage-photos/', import.meta.url)).filter(name => name.endsWith('.webp')).sort()
    .map(name => 'assets/stage-photos/' + name),
  ...fs.readdirSync(new URL('./assets/weapon-thumbnails/', import.meta.url)).filter(name => name.endsWith('.png')).sort()
    .map(name => 'assets/weapon-thumbnails/' + name),
  ...fs.readdirSync(new URL('./assets/locker-photos/', import.meta.url)).filter(name => name.endsWith('.png')).sort()
    .map(name => 'assets/locker-photos/' + name),
  'loading-screen-adapter.mjs', 'assets/loading/arena.webp',
  'mural-atlas-adapter.mjs',
  'bot-paint-observation-adapter.mjs',
  'issue-418-adapter.mjs','world-quality.mjs','quality-probe.mjs','texlib-adapter.mjs','texlib.mjs',
  'boss-hit-adapter.mjs',
  'team-special-signal-adapter.mjs',
  'issue-190-adapter.mjs', 'paint-mipmap-probe.mjs', 'issue-472-adapter.mjs',
  'screenfx-damage-reset-adapter.mjs', 'composer-format-adapter.mjs', 'composer-target-adapter.mjs', 'screenfx-lens-release-adapter.mjs', 'actor-weapon-input-adapter.mjs', 'bot-refill-release-adapter.mjs', 'bot-edge-guard-adapter.mjs', 'bot-splatling-adapter.mjs', 'bot-family-input-adapter.mjs',
  'fx-actor-lifetime-adapter.mjs',
  'hud-snapshots-adapter.mjs', 'hud-snapshots.mjs', 'layout-sample.mjs',
  'hud-authority-adapter.mjs', 's3-hud-look-adapter.mjs', 'hud-idle-layers-adapter.mjs', 'hud-live-cost-adapter.mjs', 's3-squid-look-adapter.mjs', 'swim-splash-adapter.mjs', 'swim-surface.mjs', 'walk-presentation.mjs', 'walk-presentation-adapter.mjs', 's3-face-look-adapter.mjs', 's3-hair-look-adapter.mjs', 'bob-temple-rim-adapter.mjs', 'bob-upper-cuff-adapter.mjs', 'knot-ventral-seat-adapter.mjs', 'fonts/iw-s3-digits.woff2', 'fonts/iw-s3-jp.woff2', 'fonts/OFL-RoundedMplus1c.txt', 'hud/s3-squid-badge.svg',
  'result-continuation-adapter.mjs', 'result-continuation.mjs',
  'showcase-shadow.mjs', 'showcase-shadow-adapter.mjs', 'showcase-alpha-adapter.mjs',
  'team-wipeout.mjs', 'team-wipeout-adapter.mjs',
  'splatling-reticle.mjs', 'splatling-reticle-adapter.mjs',
  'portrait-guard.mjs', 'portrait-guard-adapter.mjs',
  'final-minute-music-adapter.mjs',
  'final-count-adapter.mjs',
  'turf-lead-adapter.mjs',
  'score-reticle-adapter.mjs', 'map-teammate-status-adapter.mjs',
  'issue-461-sfx-mute.mjs', 'issue-480-camera-shake-fidelity.mjs',
  'audio-listener-adapter.mjs', 'runtime/audio-listener.mjs',
  'resource-adapter.mjs', 'shadow-visibility-pass.mjs', 'resource-budget.mjs', 'gtao-budget.mjs', 'grade-output-fusion.mjs', 'portrait-work.mjs', 'showcase-shader-warm.mjs', 'showcase-shader-warm-adapter.mjs', 'depth-cache.mjs',
  'aim-profile-adapter.mjs', 'aim-profile.mjs', 'medal-adapter.mjs',
  'ui-actor-lifetime-adapter.mjs',
  'tenacity-adapter.mjs', 'tenacity.mjs',
  'idle-adapter.mjs', 'idle-resources.mjs', 'pause-frame-retention.mjs', 'music-idle.mjs',
  'lobby-resource-adapter.mjs', 'minimap-resource-adapter.mjs', 'refl-skip-adapter.mjs', 'finish-tape-adapter.mjs',
  'adapter.mjs', 'gyro.mjs', 'install.mjs', 'menu-preview.mjs', 'menu.mjs', 'preview-retirement.mjs',
  'offline-offscreen-budget.mjs', 'hidden-form-matrix-budget.mjs',
  'roller-motion.mjs', 'roller-visual.mjs', 'surface.mjs', 'landing-rigidity-adapter.mjs', 'match-retainer-adapter.mjs', 'first-touch-adapter.mjs', 'touch-relayout.mjs',
  'offscreen-visual-budget.mjs',
  'platform-adapter.mjs', 'platform-lifecycle.mjs', 'platform-game.mjs', 'presentation-clock.mjs',
  'platform-input.mjs', 'platform-audio.mjs', 'platform-transport.mjs',
  'mobile-platform.mjs', 'gyro-permission.mjs', 'gyro-startup.mjs',
  'screen-angle.mjs', 'frame-order-adapter.mjs', 'charger-sight.mjs',
  'paint-hotpath-adapter.mjs',
  'distance-hotpath-adapter.mjs',
  'bot-navigation-adapter.mjs', 'bot-navigation.mjs', 'firefight-tier-budget.mjs',
  'root-hair-spring-adapter.mjs',
  'collision-hotpath-adapter.mjs', 'shooter-hud-hotpath-adapter.mjs',
  'paint-attribute-upload-cache.mjs', 'native-paint-tick-batch.mjs', 'native-paint-transfer.mjs',
  'paint-render-regions-adapter.mjs', 'paint-profile-batch.mjs', 'paint-profile-draw-runs.mjs', 'paint-profile-bounds.mjs', 'paint-profile-shader.mjs', 'paint-profile-compatibility.mjs', 'paint-dry-regions.mjs', 'paint-dry-region-grid.mjs', 'paint-regional-mips.mjs', 'paint-native-mip-guard.mjs',
  'geometry-build-storage.mjs', 'geometry-build-storage-adapter.mjs', 'runtime-frame-scratch-adapter.mjs', 'motion-diagnostics.mjs', 'shoe-read-transform-adapter.mjs', 'scenery-bounds-adapter.mjs',
  'range-frame-pacing.mjs', 'refresh-aware-dynres-adapter.mjs', 'range-frame-profiler.mjs', 'range-hitch-tracer.mjs', 'debug-phase-attribution.mjs', 'debug-game-cpu.mjs', 'debug-common-timeline.mjs', 'debug-gpu-browser-evidence.mjs', 'debug-worker-timeline.mjs', 'debug-ab-runtime.mjs', 'flight-log.mjs', 'debug-breakdown.mjs', 'debug-scopes.mjs', 'debug-worker-breakdown.mjs', 'debug-worker-steps.mjs', 'range-frame-pacing-adapter.mjs',
  // Terminal composition dependencies are build inputs even when this layer's
  // adaptQualitySource does not directly invoke them. Preserve existing order.
  // Full terminal composer owns these additional build-only queue transformers.
  'queue-remaining-gameplay-20261026-adapter.mjs', 'queue-remaining-inkflight-20261026-adapter.mjs',
  'queue-remaining-ui-network-20261026-adapter.mjs', 'queue-remaining-world-20261026-adapter.mjs',
  'queue-remaining-paint-20261026-adapter.mjs', 'queue-reviewed-world-carryover-20261026-adapter.mjs', 'queue-historical-character-20261026-adapter.mjs',
  'queue-historical-source-motion-20261026-adapter.mjs',
  'queue-remaining-visual-20261027-adapter.mjs', 'queue-audio-build-20261027-adapter.mjs',
  'queue-combat-world-20261027-adapter.mjs',
  'queue-ui-input-20261029-adapter.mjs', 'queue-ui-continuation-20261029-adapter.mjs', 'queue-visual-continuation-20261029-adapter.mjs', 'queue-world-native-20261029-adapter.mjs',
  'queue-combat-network-20261029-adapter.mjs', 'queue-audio-20261029-adapter.mjs',
  'queue-late-root-20261029-adapter.mjs',
  'added-ui-motion-adapter.mjs', 'drive-core-queue-adapter.mjs',
  'drive-visual-audio-adapter.mjs', 'fx-empty-pools-adapter.mjs',
  'ink-ripple-presentation-adapter.mjs', 'perf-readout-adapter.mjs',
  'queue-world-20261024-adapter.mjs', 'showcase-idle-pools-adapter.mjs',
  'touch-menu-context-stability-adapter.mjs',
  'tablet-touch-responsiveness-adapter.mjs', 'brush-rapid-fire-ui-adapter.mjs', 'map-open-stability-adapter.mjs', 'minimap-sparse-adapter.mjs',
  'design-refresh-adapter.mjs', 'multiplayer-design-adapter.mjs', 'menu-weapon-art.mjs', 'weapon-gauges.mjs', 'weapon-sort.mjs', 'weapon-board.mjs', 'loadout-gear-art.mjs', 'zevant-logo.mjs', 'ui-fonts-adapter.mjs', 'weapon-icons-adapter.mjs', 'squid-art.mjs', 'match-ui-adapter.mjs', 'judge-stage-adapter.mjs', 'judge-stage.mjs', 'judge-stage-layout.mjs',
  ...['big', 'small'].flatMap(who => ['wait', 'win', 'lose'].map(pose => `assets/judge/${who}-${pose}.webp`)), 'showcase-stance-adapter.mjs', 'fonts/zv-display.woff2', 'fonts/zv-text.woff2',
];

export function replaceOnce(code, before, after, label) {
  const at = code.indexOf(before);
  if (at < 0 || code.indexOf(before, at + before.length) !== -1) {
    throw new Error(`INKWAVE quality patch conflict (${label}): expected exactly one connection`);
  }
  return code.slice(0, at) + after + code.slice(at + before.length);
}

// Presentation-order corrections run last, on this layer's finished output.
export function adaptQualitySource(rel, code) {
  code = adaptRootHairSpring(rel, code, replaceOnce);
  code = adaptLobbySlotTransform(rel, code);
  code = adaptMaterialHandoff(rel, code);
  code = adaptCameraFovCache(rel, code);
  if (rel === 'src/ui/hud.js') code = replaceOnce(code, "      d.el.style.transform = `rotate(${ang.toFixed(3)}rad)`;\n      d.el.style.opacity = o.toFixed(2);", "      const transform = `rotate(${ang.toFixed(3)}rad)`, opacity = o.toFixed(2);\n      if (d._transform !== transform) { d._transform = transform; d.el.style.transform = transform; }\n      if (d._opacity !== opacity) { d._opacity = opacity; d.el.style.opacity = opacity; }", 'damage-direction unchanged style writes');
  code = adaptMuralAtlas(rel, code, replaceOnce);
  code = adaptIssue482(rel, code);
  code = adaptIssue405(rel, code);
  code = adaptIssue484(rel, code);
  const framed = adaptFrameOrder(rel, adaptFirefightTierBudget(rel, adaptQualityLayer(rel, code), replaceOnce));
  const paced = adaptRefreshAwareDynRes(rel, adaptRangeFramePacing(rel, framed), replaceOnce);
  let broadphased = adaptCollisionHotpath(rel, paced, replaceOnce);
  if (rel === 'src/game/physics.js') {
    broadphased = replaceOnce(broadphased, '        if (tmin > tmax) { miss = true; break; }', '        if (tmin > tmax || tmin > best) { miss = true; break; }', 'reject OBB slabs beyond the current nearest hit');
    broadphased = replaceOnce(broadphased,
      '    const yLo = Math.min(origin.y, ey) - 1e-6;\n    const yHi = Math.max(origin.y, ey) + 1e-6;',
      '    const yLo = Math.min(origin.y, ey) - 1e-6;\n    const yHi = Math.max(origin.y, ey) + 1e-6;\n    const xLo = Math.min(origin.x, ex) - 1e-6, xHi = Math.max(origin.x, ex) + 1e-6;\n    const zLo = Math.min(origin.z, ez) - 1e-6, zHi = Math.max(origin.z, ez) + 1e-6;',
      'compute horizontal ray reach once per ray');
    broadphased = replaceOnce(broadphased,
      '      if (b.aabbMin?.y > yHi || b.aabbMax?.y < yLo) continue;',
      '      if (b.aabbMin?.y > yHi || b.aabbMax?.y < yLo) continue;\n      if (b.aabbMin && (b.aabbMin.x > xHi || b.aabbMax.x < xLo || b.aabbMin.z > zHi || b.aabbMax.z < zLo)) continue;',
      'discard horizontally disjoint raycast blocks');
  }
  const painted = adaptFxEmptyPools(rel, adaptPerfReadout(rel, adaptPaintHotpath(rel, broadphased, replaceOnce), replaceOnce), replaceOnce);
  const lazy = adaptComposerTarget(rel, adaptDistanceHotpath(rel, painted, replaceOnce), replaceOnce);
  const navigated = adaptMenuNavigationTimer(rel, adaptComposerFormat(rel, lazy, replaceOnce), replaceOnce);
  const botNav = adaptBotNavigation(rel, adaptInkVolumes(rel, adaptClothDerivativeFlow(rel, adaptRuntimeFrameScratch(rel, adaptSceneryBounds(rel, adaptShoeReadTransform(rel, navigated, replaceOnce), replaceOnce), replaceOnce)), replaceOnce), replaceOnce);
  const envAdapted = adaptBossWarmRtSource(rel, adaptNativeEnvOverdrawSource(rel, botNav, replaceOnce), replaceOnce);
  return adaptMotionSampleFkRange(rel, adaptSettingsUi(rel, adaptEnginePerformanceHotpaths(rel, envAdapted, replaceOnce), replaceOnce), replaceOnce);
}

function adaptQualityLayer(rel, code) {
  if (rel === 'src/game/actor.js') {
    code = replaceOnce(code,
      '  _finishFrame(dt) {\n    rememberSuperJumpGround(this);\n    const a = this.anim;',
      '  _finishFrame(dt) {\n    rememberSuperJumpGround(this);\n    const a = this.anim;\n    a.isBot = this.isBot === true;',
      'carry bot identity to visual-only Character scheduling');
  }
  code = adaptBotPaintObservation(rel, code);
  code = adaptScreenfxDamageReset(rel, code, replaceOnce);
  code = adaptScreenfxLensRelease(rel, code, replaceOnce);
  code = adaptActorWeaponInput(rel, code, replaceOnce);
  code = adaptBotRefillRelease(rel, code, replaceOnce);
  code = adaptBotEdgeGuard(rel, code, replaceOnce);
  code = adaptBotSplatling(rel, code, replaceOnce);
  code = adaptBotFamilyInput(rel, code, replaceOnce);
  code = adaptFinalMinuteMusic(rel, code, replaceOnce);
  code = adaptFinalCount(rel, code, replaceOnce);
  code = adaptTurfLead(rel, code, replaceOnce);
  code = adaptScoreReticle(rel, code, replaceOnce);
  code = adaptMapTeammateStatus(rel, code, replaceOnce);
  code = adaptIssue427(rel, code);
  code = adaptClothingGear(rel, code, replaceOnce);
  code = adaptBossHit(rel, code);
  code = adaptTeamSpecialSignal(rel, code, replaceOnce);
  code = adaptIssue460Source(rel, code);
  code = adaptIssue461Source(rel, code);
  code = adaptAudioListener(rel, code);
  code = adaptRetargetBranchUpdates(rel, code);
  code = adaptMotionFkHotpath(rel, code, replaceOnce);
  code = adaptSquidMotionBinding(rel, code, replaceOnce);
  if (rel === 'src/game/motion/root-hair.js') {
    code = replaceOnce(code,
      `  const c=this.c;c._kidXform(c.bones.head,this.p,this.head);this.q.copy(this.head).invert();this.axis.set(0,rootTurnRate,0).applyQuaternion(this.q);`,
      `  const c=this.c;this.head.identity();for(let x=c.bones.head;x&&x!==c.kid;x=x.parent)this.head.premultiply(x.quaternion);this.q.copy(this.head).invert();this.axis.set(0,rootTurnRate,0).applyQuaternion(this.q);`,
      'use quaternion-only walk for head in RootHairInertia.update');
    code = replaceOnce(code,
      `    const input=this.axis.getComponent(k)*e.gain;`,
      `    const input=(k===0?this.axis.x:k===1?this.axis.y:this.axis.z)*e.gain;`,
      'inline axis component access in RootHairInertia.update');
    code = replaceOnce(code,
      `   c._kidXform(e.bone.parent,this.p,this.parent);`,
      `   if(e.bone.parent===c.bones.head)this.parent.copy(this.head);else{this.parent.identity();for(let x=e.bone.parent;x&&x!==c.kid;x=x.parent)this.parent.premultiply(x.quaternion);}`,
      'use quaternion-only walk for hair parent in RootHairInertia.update');
  }

  if (rel === 'src/game/motion/locomotion-profile.js') {
    code = replaceOnce(code,
      ` const hairIndices=bank.bones.map((b,i)=>/^Hair/.test(b.name)?i:-1).filter(i=>i>=0);
 const hairMean=bank.bones.map(()=>new THREE.Vector3()),headInverse=new THREE.Quaternion(),hairAxis=new THREE.Vector3();
 for(let i=0;i<n;i++){
  bank.sample(clip,i/n*clip.frames,pose,true);
  // The cycle centre, not an unrelated idle clock, is the neutral pose for
  // shortened steps. Full FK centres also retain independent torso helpers.
  for(let k=0;k<bank.bones.length;k++)centers[k].addScaledVector(pose.wp[k],1/n);
  if(!i)centerPose.copy(pose);else centerPose.mix(pose,1/(i+1));
  headInverse.copy(pose.wq[bank.index.head]).invert();
  for(const k of hairIndices){
   const child=bank.bones.findIndex(b=>b.parent===k&&/^Hair/.test(b.name));
   if(child>=0)hairAxis.subVectors(pose.wp[child],pose.wp[k]);
   else {const parent=bank.bones[k].parent;hairAxis.subVectors(bank.rest.wp[k],bank.rest.wp[parent]);hairAxis.applyQuaternion(bank.rest.wq[k].clone().invert()).applyQuaternion(pose.wq[k]);}
   if(hairAxis.lengthSq()>1e-12)hairMean[k].add(hairAxis.normalize().applyQuaternion(headInverse));
  }`,
      ` const hairIndices=bank.bones.map((b,i)=>/^Hair/.test(b.name)?i:-1).filter(i=>i>=0);
 const hairMeta=bank._hairMeta||(bank._hairMeta=hairIndices.map(k=>{const child=bank.bones.findIndex(b=>b.parent===k&&/^Hair/.test(b.name));const parent=bank.bones[k].parent;return {k,child,restDir:child<0?bank.rest.wp[k].clone().sub(bank.rest.wp[parent]).applyQuaternion(bank.rest.wq[k].clone().invert()):null};}));
 const hairMean=bank.bones.map(()=>new THREE.Vector3()),headInverse=new THREE.Quaternion(),hairAxis=new THREE.Vector3();
 for(let i=0;i<n;i++){
  bank.sample(clip,i/n*clip.frames,pose,true);
  // The cycle centre, not an unrelated idle clock, is the neutral pose for
  // shortened steps. Full FK centres also retain independent torso helpers.
  for(let k=0;k<bank.bones.length;k++)centers[k].addScaledVector(pose.wp[k],1/n);
  if(!i)centerPose.copy(pose);else centerPose.mix(pose,1/(i+1));
  headInverse.copy(pose.wq[bank.index.head]).invert();
  for(let hi=0;hi<hairMeta.length;hi++){
   const {k,child,restDir}=hairMeta[hi];
   if(child>=0)hairAxis.subVectors(pose.wp[child],pose.wp[k]);
   else hairAxis.copy(restDir).applyQuaternion(pose.wq[k]);
   if(hairAxis.lengthSq()>1e-12)hairMean[k].add(hairAxis.normalize().applyQuaternion(headInverse));
  }`,
      'precompute hair child indices and rest directions in locomotionProfile');
  }

  if (rel === 'src/game/motion/retarget.js') {
    code = replaceOnce(code,
      '  this.accessories.push({bone,i,hairReady:false,hairQ:new THREE.Quaternion(),restSourceQ:this.bank.rest.wq[i].clone().invert(),...options});',
      '  this.accessories.push({bone,i,hairReady:false,hairQ:new THREE.Quaternion(),restSourceQ:this.bank.rest.wq[i].clone().invert(),restHeadRelQ:options.head!==undefined?this.bank.rest.wq[options.head].clone().invert().multiply(this.bank.rest.wq[i]).invert():null,...options});',
      'precompute static restHeadRelQ for hair accessories');
    code = replaceOnce(code,
      ` applyAccessories(pose,{hairTargets=null,shootBlend=0,dt=0}={}) {
  const c=this.character;
  for(const e of this.accessories){
   if(e.hair){
    // Express hair deformation in source HEAD space. This preserves arbitrary target hair rest directions.
    this.q.copy(pose.wq[e.head]).invert().multiply(pose.wq[e.i]);
    this.q3.copy(this.bank.rest.wq[e.head]).invert().multiply(this.bank.rest.wq[e.i]).invert();
    this.q.multiply(this.q3);
    if(hairTargets?.total>0){
     const gain=e.hairGain*(HOST_HAIR.amplitude+(HOST_HAIR.aimAmplitude-HOST_HAIR.amplitude)*clamp(shootBlend,0,1));
     this.q.identity().slerp(hairTargets.q[e.i],gain);
     // Continuous-time response in HEAD space: suppress residual curve/clip
     // cusps on long host strands without making hair lag behind head turns.
     if(!e.hairReady){e.hairQ.copy(this.q);e.hairReady=true;}
     else e.hairQ.slerp(this.q,-Math.expm1(-HOST_HAIR.response*Math.max(0,dt)));
     this.q.copy(e.hairQ);
    }
    c._kidXform(c.bones.head,this.p,this.q3);this.q.premultiply(this.q3);
   }else this.q.copy(pose.wq[e.i]).multiply(e.restSourceQ);
   c._kidXform(e.bone.parent,this.p,this.q2);this.q2.invert().multiply(this.q);e.bone.quaternion.copy(this.q2).normalize();
  }
 }`,
      ` applyAccessories(pose,{hairTargets=null,shootBlend=0,dt=0}={}) {
  const c=this.character;
  const headWorldQ=this._headWorldQ||(this._headWorldQ=new THREE.Quaternion());
  const poseHeadInvQ=this._poseHeadInvQ||(this._poseHeadInvQ=new THREE.Quaternion());
  let headWorldReady=false,lastHead=-1;
  const hasHairTargets=hairTargets?.total>0;
  const ampScale=hasHairTargets?(HOST_HAIR.amplitude+(HOST_HAIR.aimAmplitude-HOST_HAIR.amplitude)*clamp(shootBlend,0,1)):0;
  const hairAlpha=hasHairTargets?-Math.expm1(-HOST_HAIR.response*Math.max(0,dt)):0;
  for(const e of this.accessories){
   if(e.hair){
    // Express hair deformation in source HEAD space. This preserves arbitrary target hair rest directions.
    if(hasHairTargets){
     const gain=e.hairGain*ampScale;
     this.q.identity().slerp(hairTargets.q[e.i],gain);
     // Continuous-time response in HEAD space: suppress residual curve/clip
     // cusps on long host strands without making hair lag behind head turns.
     if(!e.hairReady){e.hairQ.copy(this.q);e.hairReady=true;}
     else e.hairQ.slerp(this.q,hairAlpha);
     this.q.copy(e.hairQ);
    }else{
     if(e.head!==lastHead){poseHeadInvQ.copy(pose.wq[e.head]).invert();lastHead=e.head;}
     this.q.copy(poseHeadInvQ).multiply(pose.wq[e.i]);
     if(e.restHeadRelQ)this.q.multiply(e.restHeadRelQ);
     else{this.q3.copy(this.bank.rest.wq[e.head]).invert().multiply(this.bank.rest.wq[e.i]).invert();this.q.multiply(this.q3);}
    }
    if(!headWorldReady){c._kidXform(c.bones.head,this.p,headWorldQ);headWorldReady=true;}
    this.q.premultiply(headWorldQ);
   }else this.q.copy(pose.wq[e.i]).multiply(e.restSourceQ);
   if(e.bone.parent===c.bones.head&&headWorldReady)this.q2.copy(headWorldQ);
   else c._kidXform(e.bone.parent,this.p,this.q2);
   this.q2.invert().multiply(this.q);e.bone.quaternion.copy(this.q2).normalize();
  }
 }`,
      'hoist invariant head world transform and restHeadRelQ in applyAccessories');
  }
  if (rel === 'src/game/motion/source-controller.js') {
    code = replaceOnce(code,
      '     this.bank.sample(cl,mod(this.phase+p.feet[0].strike,1)*cl.frames,this.overlay);\n     this.mixUpper(this.overlay,weight/(upperTotal+weight));upperTotal+=weight;',
      '     this.bank.sample(cl,mod(this.phase+p.feet[0].strike,1)*cl.frames,this.overlay,undefined,false);\n     this.mixUpper(this.overlay,weight/(upperTotal+weight),false);upperTotal+=weight;',
      'skip intermediate FK on upper-body overlay sample and mix');
    code = replaceOnce(code,
      '   this.mixUpper(locomotionProfile(this.bank,name).centerPose,this.pivotWeight);',
      '   this.mixUpper(locomotionProfile(this.bank,name).centerPose,this.pivotWeight,false);',
      'skip intermediate FK on pivot upper-body mix');
    code = replaceOnce(code,
      '    if(f<=cl.frames){this.bank.sample(cl,f,this.overlay,false);const weight=SMOOTH(f/2)*SMOOTH((cl.frames-f)/3);const upperOnly=moving||sourceActionUpperOnly(family,action);if(upperOnly)this.mixUpper(this.overlay,weight);else this.pose.mix(this.overlay,weight);this.currentClips.push({name:action,frame:f,weight,upperOnly});}',
      '    if(f<=cl.frames){this.bank.sample(cl,f,this.overlay,false,false);const weight=SMOOTH(f/2)*SMOOTH((cl.frames-f)/3);const upperOnly=moving||sourceActionUpperOnly(family,action);if(upperOnly)this.mixUpper(this.overlay,weight,false);else this.pose.mix(this.overlay,weight);this.currentClips.push({name:action,frame:f,weight,upperOnly});}',
      'skip intermediate FK on action overlay sample and mix');
    code = replaceOnce(code,
      ' mixUpper(pose,weight){for(let i=0;i<this.upperMask.length;i++)if(this.upperMask[i]){this.pose.p[i].lerp(pose.p[i],weight);this.pose.q[i].slerp(pose.q[i],weight);this.pose.s[i].lerp(pose.s[i],weight);}this.pose.fk();}',
      ' mixUpper(pose,weight,doFk=true){for(let i=0;i<this.upperMask.length;i++)if(this.upperMask[i]){this.pose.p[i].lerp(pose.p[i],weight);this.pose.q[i].slerp(pose.q[i],weight);this.pose.s[i].lerp(pose.s[i],weight);}if(doFk)this.pose.fk();}',
      'optional doFk parameter in mixUpper');
    code = replaceOnce(code,
      `   const rr=(c.limbs.armR.a+c.limbs.armR.b)*0.995,rl=(c.limbs.armL.a+c.limbs.armL.b)*0.995;
   for(let k=0;k<16;k++){
    this.gripV2.subVectors(this.fitR,this.shoulderR);if(this.gripV2.length()>rr)this.fitR.copy(this.shoulderR).add(this.gripV2.setLength(rr));
    this.fitL.copy(this.fitR).add(this.gripV);this.gripV2.subVectors(this.fitL,this.shoulderL);
    if(this.gripV2.length()>rl)this.fitR.add(this.shoulderL).add(this.gripV2.setLength(rl)).sub(this.fitL);
   }`,
      `   const rr=(c.limbs.armR.a+c.limbs.armR.b)*0.995,rl=(c.limbs.armL.a+c.limbs.armL.b)*0.995,rr2=rr*rr,rl2=rl*rl;
   for(let k=0;k<16;k++){
    let changed=false;
    this.gripV2.subVectors(this.fitR,this.shoulderR);const dR2=this.gripV2.lengthSq();if(dR2>rr2){this.fitR.copy(this.shoulderR).addScaledVector(this.gripV2,rr/Math.sqrt(dR2));changed=true;}
    this.fitL.copy(this.fitR).add(this.gripV);this.gripV2.subVectors(this.fitL,this.shoulderL);const dL2=this.gripV2.lengthSq();
    if(dL2>rl2){this.fitR.add(this.shoulderL).addScaledVector(this.gripV2,rl/Math.sqrt(dL2)).sub(this.fitL);changed=true;}
    if(!changed)break;
   }`,
      'early-exit bimanual reach projection in alignWeapon when within arm reach spheres');
  }
  code = adaptAimProfiles(rel, code);
  code = adaptMedalSource(rel, code);
  code = adaptResourceSource(rel, code, replaceOnce);
  code = adaptFxActorLifetime(rel, code, replaceOnce);
  if (rel === 'src/main.js') {
    code = replaceOnce(code,
      "    // your team on the podium\n    const team = m.actors.filter((a) => a.team === myTeam);\n    this.showcase.showResults(myTeam, won, G.teamColors[myTeam], team.map((a) => ({ weapon: a.weaponId, style: a.character.style || { hair: a.slot % 4, skin: (a.slot * 3) % 4 }, name: a.name })));",
      "    // #565: showcase authority is independent of local rewards/audio.\n    const podiumTeam = m.result.winner;\n    const team = m.actors.filter((a) => a.team === podiumTeam);\n    if (podiumTeam === 0 || podiumTeam === 1) this.showcase.showResults(podiumTeam, true, G.teamColors[podiumTeam], team.map((a) => ({ weapon: a.weaponId, style: a.character.style || { hair: a.slot % 4, skin: (a.slot * 3) % 4 }, name: a.name })));",
      'winner-only Turf showcase');
  }
  if (rel === 'src/game/match.js') {
    code = replaceOnce(code,
      '    this.bossMode?.dispose(); this.bossMode = null; this.boss = null;',
      "    emit('match:dispose', { match: this });\n    this.bossMode?.dispose(); this.bossMode = null; this.boss = null;",
      'release match-owned boss audio before disposal');
  }
  if (rel === 'src/audio/bossAudio.js') {
    code = replaceOnce(code,
      'const end = () => { stopAll(0.4); st.active = false; st.boss = null; st.track = null; setRemap(false); };',
      'const end = () => { stopAll(0.4); if (followId) { clearInterval(followId); followId = 0; } st.active = false; st.boss = null; st.track = null; setRemap(false); };',
      'boss audio terminal interval owner');
    code = replaceOnce(code,
      "  on('match:state', ({ state, match }) => {",
      "  on('match:dispose', ({ match }) => { if (st.active && match?.boss && match.boss === st.boss) end(); });\n  on('match:state', ({ state, match }) => {",
      'boss audio follows its matching disposal');
    code = replaceOnce(code,
      "    if (state === 'results' || state === 'judge') { stopAll(0.3); setRemap(false); }",
      "    if ((state === 'results' || state === 'judge') && match.mode === 'boss' && match.boss === st.boss) end();",
      'boss audio terminal state releases retained graph');
  }
  if (rel === 'src/ui/hud.js') {
    code = replaceOnce(code,
      "    // per-shot kick (recoil events) on top of the live cone the engine reports in screen px (already includes bloom)",
      "    // Rebuild the source Charger/Spinner charge ring when an older weapon cache outlives its DOM.\n" +
      "    if ((L.kind === 'charger' || L.kind === 'splatling') && (!this._chargeEl || !this.ret.contains(this._chargeEl))) this._buildReticle(L.kind);\n" +
      "    // per-shot kick (recoil events) on top of the live cone the engine reports in screen px (already includes bloom)",
      'reticle ring stale-DOM recovery without changing locked original UI input');
    code = replaceOnce(code,
      "      this._killCard(victim, 'kill');",
      "      this._killCard(victim, 'kill');\n      // #593: Turf uses ordinary splat confirmation and independent team WIPEOUT.\n      if (G.match?.mode === 'turf') return;",
      'Turf excludes arcade personal streak ribbons');
    code = replaceOnce(code,
      "      const kk = L.kind === 'blaster' ? 0 : this._kick * this._kick * (L.kind === 'splatling' ? 4 : 7);\n      const sp = clamp((+ch.spread || 0) + this._bloom * (L.kind === 'blaster' ? 5 : 2.5) + kk, 0, 90);",
      "      // #560: Game already projects the authoritative weapon cone.\n      const sp = clamp(+ch.spread || 0, 0, 90);\n      if (L.bl !== 0) { L.bl = 0; this.ret.style.setProperty('--bl', '0'); }",
      'authoritative HUD spread, no second recoil cone');
  }
  code = adaptHudSnapshots(rel, code, replaceOnce);
  code = adaptTenacity(rel, code, replaceOnce);
  if (rel !== 'src/ui/menus.js') code = adaptResultContinuation(rel, code, replaceOnce);
  code = adaptShowcaseShadow(rel, code, replaceOnce);
  code = adaptShowcaseAlpha(rel, code, replaceOnce);
  code = adaptTeamWipeout(rel, code, replaceOnce);
  code = adaptSplatlingReticle(rel, code, replaceOnce);
  code = adaptPortraitGuard(rel, code, replaceOnce);
  code = adaptIssue465(rel, code);
  code = adaptIssue481(rel, code);
  code = adaptIssue479(rel, code);
  code = adaptTexlibSource(rel, code);
  code = adaptIssue477Source(rel, code);
  code = adaptIdleSource(rel, code, replaceOnce);
  code = adaptIssue480Source(rel, code);
  code = adaptReflSkip(rel, code, replaceOnce);
  code = adaptLobbyResources(rel, code);
  code = adaptMinimapResources(rel, code);
  code = adaptUiActorLifetime(rel, code, replaceOnce);
  code = adaptLandingRigidity(rel, code);
  code = adaptMatchRetainers(rel, code, replaceOnce);
  code = adaptQualityIssue418(rel, code);
  if (rel === 'src/main.js') {
    code = "import { updateSplatGhosts } from '../patches/splatoon3/issue-284-adapter.mjs';\n" + code;
    code = replaceOnce(code, 'this.fxHooks?.update?.(worldDt);', '{ this.fxHooks?.update?.(worldDt); updateSplatGhosts(G, worldDt); }', 'ghost presentation in existing FX cadence');
  }
  code = adaptIssue483(rel, code);
  code = adaptPaintMipmaps(rel, code);
  code = patchLobbySetShowcase(rel, code);
  code = adaptSlosherEmergeGate(rel, code);
  // Issue #580 runs before the final HUD-authority pass so shared HUD anchors
  // are composed once on the finished presentation layer.
  code = adaptFinishTape(rel, code);
  code = adaptHudAuthority(rel, code);
  // Splatoon 3 HUD look composes on the finished gauge/roster markup.
  code = adaptS3HudLook(rel, code);
  code = adaptHudIdleLayers(rel, code, replaceOnce);
  code = adaptS3SquidLook(rel, code);
  code = adaptSwimSplash(rel, code, replaceOnce);
  code = adaptWalkPresentation(rel, code, replaceOnce);
  code = adaptS3FaceLook(rel, code);
  code = adaptS3HairLook(rel, code);
  code = adaptHeadgear(rel, code);
  if (rel === 'src/core/mobile.js') {
    code = adaptFirstTouch(rel, code);
    code = adaptTouchRelayout(rel, code);
  }
  code = adaptPlatformSource(rel, code);
  if (rel === 'src/main.js') {
    code = "import { normalizeViewSettings } from '../patches/local-quality/view-settings.mjs';\n" + code;
    code = replaceOnce(code,
      "migrateAimProfiles(loadJSON('inkwave.settings', initialGyroDefaults(DEFAULT_SETTINGS, this.mobile)), DEFAULT_SETTINGS)",
      "migrateAimProfiles(normalizeViewSettings(loadJSON('inkwave.settings', initialGyroDefaults(DEFAULT_SETTINGS, this.mobile)), DEFAULT_SETTINGS), DEFAULT_SETTINGS)",
      'finite persisted camera and mouse settings');
    code = replaceOnce(code,
      '    applyAimSettingsChange(this.settings, partial);',
      '    partial = normalizeViewSettings({ ...partial }, this.settings);\n    applyAimSettingsChange(this.settings, partial);',
      'finite live camera and mouse settings');
  }

  // #363/#367: Splatoon 3 holds the lens off the player's right even when the boom is
  // clear. The shipped term only reached that while the boom was forced short, because
  // closeK hits 0 at curDist >= 2.8, so normal follow stayed vertically centred behind the
  // crosshair. SH0 adds a persistent baseline and keeps the obstruction-driven shift at its
  // full current range at closeK = 1.
  // SH0 is deliberately modest and explicitly unquantified: Splatoon 3 publishes no shoulder
  // offset and none is pinned in this repository, so this is NOT a claimed Nintendo constant.
  // The shift stays a parallel lens+target offset, so the aim direction is unchanged; the
  // right-side wall probe, muzzle-to-target parallax, obstacle avoidance, input axes and the
  // Charger zoom profile are all untouched.
  if (rel === 'src/game/cameraRig.js') {
    code = replaceOnce(code,
      "    if (this.mode !== this._prevMode || (this.mode === 'follow' && this.target !== this._prevTarget)) {\n",
      "    if (this.mode !== this._prevMode || (this.mode === 'follow' && this.target !== this._prevTarget)) {\n" +
      "      this._inkwaveCameraProbeCache = null;\n",
      'camera probe mode/target invalidation');
    code = replaceOnce(code,
      '    G.physics.cameraProbe(this.pivot, _back, this.wantDist, 0.62, _probe);',
      '    // #862: Physics.cameraProbe only queries the current level broadphase. Reuse its exact\n' +
      '    // result while the follow probe is effectively stationary (1 mm pivot/want-distance\n' +
      '    // tolerance and 0.001 unit-vector delta); keep a short bound for\n' +
      '    // geometry edits that preserve the Level/collection objects.\n' +
      '    const _qcPhysics = G.physics, _qcLevel = _qcPhysics.level;\n' +
      '    const _qcOld = this._inkwaveCameraProbeCache;\n' +
      '    const _qcAge = _qcOld ? _qcOld.age + (Number.isFinite(dt) ? Math.max(0, dt) : 0) : 0;\n' +
      '    const _qcPX = _qcOld ? this.pivot.x - _qcOld.px : Infinity;\n' +
      '    const _qcPY = _qcOld ? this.pivot.y - _qcOld.py : Infinity;\n' +
      '    const _qcPZ = _qcOld ? this.pivot.z - _qcOld.pz : Infinity;\n' +
      '    const _qcBX = _qcOld ? _back.x - _qcOld.bx : Infinity;\n' +
      '    const _qcBY = _qcOld ? _back.y - _qcOld.by : Infinity;\n' +
      '    const _qcBZ = _qcOld ? _back.z - _qcOld.bz : Infinity;\n' +
      '    const _qcChanged = !_qcOld || _qcOld.target !== a || _qcOld.mode !== this.mode ||\n' +
      '      _qcOld.level !== G.level || _qcOld.physics !== _qcPhysics ||\n' +
      '      _qcOld.probe !== _qcPhysics.cameraProbe || _qcOld.raycast !== _qcPhysics.raycast ||\n' +
      '      _qcOld.collisionLevel !== _qcLevel || _qcOld.blocks !== _qcLevel?.blocks ||\n' +
      '      _qcOld.hash !== _qcLevel?.hash || _qcOld.blockStamp !== _qcLevel?.blockStamp ||\n' +
      '      _qcPX * _qcPX + _qcPY * _qcPY + _qcPZ * _qcPZ > 0.000001 ||\n' +
      '      _qcBX * _qcBX + _qcBY * _qcBY + _qcBZ * _qcBZ > 0.000001 ||\n' +
      '      Math.abs(this.wantDist - _qcOld.want) > 0.001 ||\n' +
      '      (this.wantDist !== _qcOld.want &&\n' +
      '       (_qcOld.hard !== _qcOld.want || _qcOld.soft !== _qcOld.want));\n' +
      '    if (_qcChanged || _qcAge >= 0.25) {\n' +
      '      _qcPhysics.cameraProbe(this.pivot, _back, this.wantDist, 0.62, _probe);\n' +
      '      this._inkwaveCameraProbeCache = { target: a, mode: this.mode, level: G.level,\n' +
      '        physics: _qcPhysics, probe: _qcPhysics.cameraProbe, raycast: _qcPhysics.raycast,\n' +
      '        collisionLevel: _qcLevel, blocks: _qcLevel?.blocks, hash: _qcLevel?.hash,\n' +
      '        blockStamp: _qcLevel?.blockStamp, px: this.pivot.x, py: this.pivot.y, pz: this.pivot.z,\n' +
      '        bx: _back.x, by: _back.y, bz: _back.z, want: this.wantDist,\n' +
      '        hard: _probe.hard, soft: _probe.soft, floor: _probe.floor, age: 0 };\n' +
      '    } else {\n' +
      '      _qcOld.age = _qcAge;\n' +
      '      // A free probe is equal to its sampled request distance. Keep that\n' +
      '      // endpoint live when a sub-millimetre zoom step reuses the cache.\n' +
      '      _probe.hard = _qcOld.hard === _qcOld.want ? this.wantDist : _qcOld.hard;\n' +
      '      _probe.soft = _qcOld.soft === _qcOld.want ? this.wantDist : _qcOld.soft;\n' +
      '      _probe.floor = _qcOld.floor;\n' +
      '    }',
      'stationary follow-camera collision probe cache');
  }
  if (rel === 'src/core/mobile.js') return code;
  if (rel === 'src/ui/menus.js') {
    // Keep an IME's Enter/arrow/Escape events native, including browsers
    // that report 229 on the key which ends composition.
    const compositionKey = "e.isComposing || e.keyCode === 229 || e.key === 'Process'";
    code = replaceOnce(code,
      '    if (typing) {',
      '    if (typing) {\n' +
      `      if (${compositionKey}) return true;\n`,
      'menu forwarding does not consume a composing text field key');
    code = replaceOnce(code,
      '      // commit/cancel here so it works even if the engine forwards keys late; keep them away from the menu nav',
      `      if (${compositionKey}) { e.stopPropagation(); return; }\n` +
      '      // commit/cancel here so it works even if the engine forwards keys late; keep them away from the menu nav',
      'locker and online name input preserve native composition');
    // Leave a text field through the existing direction graph. Ordinary menu
    // Tab still changes pages; only the two focused typing branches move rows.
    const oldFieldNav = "_nav(e.key === 'ArrowUp' ? 'up' : 'down')";
    const nextFieldNav = "_nav(e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey) ? 'up' : 'down')";
    code = replaceOnce(code, 'return this.' + oldFieldNav, 'return this.' + nextFieldNav, 'forwarded text navigation direction');
    code = replaceOnce(code, "input.blur(); this.setInputMode('kbm'); this." + oldFieldNav,
      "input.blur(); this.setInputMode('kbm'); this." + nextFieldNav, 'name input navigation direction');
    // Title -> MAIN used to synchronously kick off a decode() for every
    // day/dusk stage image (and desktop hero variant). On source-stage builds
    // this pins dozens of independent 800x450 SVG raster surfaces exactly as
    // the title wipe and the first player portrait enter. Only actual visible
    // stage artwork should consume decoded-image memory.
    code = replaceOnce(code,
      `  /** Warm the image cache with every stage render (hero + thumbnail, day + dusk) so switches never flash. */
  _preloadStages() {
    if (this._stageImgs) return;
    this._stageImgs = [];
    for (const m of this._maps()) {
      for (const t of ['day', 'dusk']) {
        // phones/tablets only warm the small cards; the big hero art streams in on demand (≈2 MB less on mobile data)
        for (const sm of (touchPrimary ? [true] : [true, false])) {
          const im = new Image();
          im.decoding = 'async';
          im.src = stageArt(m.id, t, sm);
          if (im.decode) im.decode().catch(() => {});
          this._stageImgs.push(im);
        }
      }
    }
  }`,
      `  /** Stage artwork is loaded by the selected hero and visible picker tickets.
   *  Do not globally decode and retain every map while entering the main menu. */
  _preloadStages() {}`,
      'title/main removes bulk stage image decode and retained atlas owners');
    code = replaceOnce(code,
      `      const imgDay = h('img', { class: 'iw-ticket__img is-day', alt: '', draggable: 'false' });
      const imgDusk = h('img', { class: 'iw-ticket__img is-dusk', alt: '', draggable: 'false' });`,
      `      const imgDay = h('img', { class: 'iw-ticket__img is-day', alt: '', draggable: 'false', loading: 'lazy', decoding: 'async' });
      const imgDusk = h('img', { class: 'iw-ticket__img is-dusk', alt: '', draggable: 'false', loading: 'lazy', decoding: 'async' });`,
      'defer offscreen stage ticket images; selected stage hero stays eager');
    code = replaceOnce(code,
      "    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(this._refit).observe(this.el);",
      "    if (typeof ResizeObserver !== 'undefined') { this._qualityFitObserver = new ResizeObserver(this._refit); this._qualityFitObserver.observe(this.el); }",
      'menu fit observer owner');
    code = replaceOnce(code,
      '    this._refit = () => { if (!this._fitQ)',
      '    this._refit = () => { if (!this._qualityDisposed && !this._fitQ)',
      'retired menu fit guard');
    code = replaceOnce(code,
      '  dispose() {\n    cancelAnimationFrame(this._raf);\n    this.wipe.cancel();\n    this.el.remove();\n  }',
      '  dispose() {\n' +
      '    this._qualityDisposed = true;\n' +
      '    cancelAnimationFrame(this._raf); cancelAnimationFrame(this._fitQ); this._fitQ = 0;\n' +
      '    this._qualityFitObserver?.disconnect(); this._qualityFitObserver = null;\n' +
      "    window.removeEventListener('resize', this._refit);\n" +
      "    document.fonts?.removeEventListener?.('loadingdone', this._refit);\n" +
      '    safeCall(() => this._scr?.destroy?.()); this._scr = null; this._cur.targetEl = null;\n' +
      '    this.wipe.cancel();\n    this.el.remove();\n  }',
      'menu fit lifetime');
    // Keep the logical target current even when touch uses the row's own tint
    // or the screen entrance temporarily hides the floating ring.
    code = replaceOnce(code,
      '    if (!want) {\n      if (C.on)',
      '    if (!want) {\n' +
      '      if (f && f.isConnected && C.targetEl !== f) {\n' +
      '        const r = f.getBoundingClientRect(), pad = f.dataset.curPad != null ? +f.dataset.curPad : 7;\n' +
      '        C.targetEl = f;\n' +
      '        C.x.target = r.left - pad; C.y.target = r.top - pad;\n' +
      '        C.w.target = r.width + pad * 2; C.h.target = r.height + pad * 2;\n' +
      '      }\n      if (C.on)',
      'hidden cursor logical target');
    code = replaceOnce(code,
      '    C.x.target = tx; C.y.target = ty; C.w.target = tw; C.h.target = th;',
      '    C.targetEl = f;\n    C.x.target = tx; C.y.target = ty; C.w.target = tw; C.h.target = th;',
      'cursor target owner');
    return adaptResultContinuation(rel, code, replaceOnce);
  }
  if (rel === 'src/ui/menu-art.js') {
    code = replaceOnce(code,
      'export function createPreview(key, ctx = {}) {',
      'function createNativePreview(key, ctx = {}) {',
      'preview factory');
    return "import { guardPreview } from '../../patches/local-quality/menu-preview.mjs';\n" + code +
      '\nexport function createPreview(key, ctx = {}) { return guardPreview(createNativePreview(key, ctx)); }\n';
  }

  if (rel === 'patches/splatoon3/runtime/walk.mjs') {
    code = replaceOnce(code,
      'oldTrack.call(this,dt,s);if(this.tread){w.vx=this.tvx;w.vz=this.tvz;}',
      'oldTrack.call(this,dt,s);if(this.tread){w.vx=this.tvx;w.vz=this.tvz;}\n' +
      '    // Scalar travel speed cannot cancel when direction reverses. One owner, no second gait update.\n' +
      '    w.scalarSpeed=w.rootMotionKnown?damp(w.scalarSpeed??0,Math.hypot(w.vx,w.vz),18,dt):0;',
      'gait scalar speed');
    return replaceOnce(code,
      'const v=this.gv,rw=smooth(tuning.runStart,tuning.runFull,v);',
      'const v=state(this).scalarSpeed??this.gv,rw=smooth(tuning.runStart,tuning.runFull,v);',
      'gait cadence source');
  }

  if (rel === 'src/world/inkShading.js') {
    code = adaptInkMicroSurface(rel, code, replaceOnce);
    // Splats of one team step over each other wherever fire overlaps. The 20mm
    // film below suits the outer rim, but on these steps it folded the turf into
    // dark creases that jumped to a new place with every shot. A step stays
    // closed while either side of it has just landed and rises, lower than the
    // rim, over the next ~0.6 s (wetness falls 40/255 per second).
    code = replaceOnce(code, '    vec2 gTn = vec2(0.0);\n',
      '    vec2 gTn = vec2(0.0); float gTw = wet;\n', 'splat overlap wetness');
    code = replaceOnce(code,
      't3.b / max(t3.a, 1e-3)) * (near / 3.0);\n',
      't3.b / max(t3.a, 1e-3)) * (near / 3.0);\n' +
      '      gTw = max(gTw, max(max(t0.g / max(t0.a, 1e-3), t1.g / max(t1.a, 1e-3)),\n' +
      '                         max(t2.g / max(t2.a, 1e-3), t3.g / max(t3.a, 1e-3))));\n',
      'splat overlap wetness on both sides');
    code = replaceOnce(code,
      'gInkD += gTn / (gTnl + 0.05) * 2.4 *',
      'gInkD += gTn / (gTnl + 0.05) * 0.6 * (1.0 - smoothstep(0.88, 0.985, gTw)) * 2.4 *',
      'same-team splat overlap step height');
    return replaceOnce(code,
      '    vec3 team = mix(uTeamA, uTeamB, tm);',
      '    // Convert per-texel derivatives to the slope of a 20mm world-space film (by-eye calibration; 4mm read as flat paint).\n' +
      '    gInkD *= uPpm * 0.02 / 1.9;\n    vec3 team = mix(uTeamA, uTeamB, tm);',
      'ink derivative units');
  }

  if (rel === 'src/world/levelMaterial.js') {
    code = replaceOnce(code,
      '    uSeeOn: { value: 0 },',
      '    uSeeOn: { value: 0 },\n    uSeeSupport: { value: new THREE.Vector4(0, 0, 0, 0) },',
      'support plane uniform');
    code = replaceOnce(code,
      '    const rt = renderer.getRenderTarget();',
      '    const n = loc?.grounded ? loc.groundN : null;\n' +
      '    if (n && Number.isFinite(n.x + n.y + n.z)) uniforms.uSeeSupport.value.set(n.x, n.y, n.z, n.dot(loc.pos));\n' +
      '    else uniforms.uSeeSupport.value.set(0, 0, 0, 0);\n' +
      '    const rt = renderer.getRenderTarget();',
      'support plane sample');
    code = replaceOnce(code,
      'uniform float uSeeFeet;',
      'uniform float uSeeFeet;\nuniform vec4 uSeeSupport;',
      'support GLSL declaration');
    code = replaceOnce(code,
      '      k *= smoothstep(dB - 0.2, dB - 0.75, dP);',
      '      k *= 1.0 - smoothstep(dB - 0.75, dB - 0.2, dP);',
      'defined depth smoothstep');
    code = replaceOnce(code,
      '      if (vWNorm.y > 0.6 && vWPos.y < feetTop) k = 0.0;',
      '      if (vWNorm.y > 0.6 && vWPos.y < feetTop) k = 0.0;\n' +
      '      // A supporting ramp is not a camera obstruction, even uphill of the feet.\n' +
      '      if (uSeeSupport.y > 0.6 && dot(vWNorm, uSeeSupport.xyz) > 0.995\n' +
      '          && abs(dot(vWPos, uSeeSupport.xyz) - uSeeSupport.w) < 0.03) k = 0.0;',
      'support ramp dithering');
    code = replaceOnce(code,
      'smoothstep(1.0, 0.8, a)',
      '(1.0 - smoothstep(0.8, 1.0, a))',
      'defined coverage smoothstep');
    code = replaceOnce(code,
      '  vec3 wn = normalize(nBase - slope.x * T - slope.y * Bt);\n' +
      '  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);',
      // Preserve Three's front/back orientation after replacing its normal.
      // Keep the exact original FrontSide expression. The correction and
      // redundant-normalization removal compile only for double-sided draws.
      '#ifdef DOUBLE_SIDED\n' +
      '  normal = normalize(mat3(viewMatrix) * (nBase - slope.x * T - slope.y * Bt)) * faceDirection;\n' +
      '#else\n' +
      '  vec3 wn = normalize(nBase - slope.x * T - slope.y * Bt);\n' +
      '  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);\n' +
      '#endif',
      'double-sided level normal orientation');
    // Offset the inactive shader branch's download text with comments only.
    // The documented upstream source stays intact; emitted arithmetic is kept.
    code = replaceOnce(code,
      "  // slopes along the face's u / v axes (height per unit length), applied in the face's world tangent frame\n",
      '', 'generated normal introduction comment');
    code = replaceOnce(code,
      '  // surface relief from the texture library; ink fills the grooves so the relief fades out under it\n' +
      '  // (on corrugated metal the ink still follows the ribs)\n',
      '', 'generated normal relief comments');
    code = replaceOnce(code,
      '   // containers + stairs',
      '', 'generated normal keep comment');
    return replaceOnce(code,
      'inkwave-level-v6',
      'inkwave-level-v6-quality3',
      'material program identity');
  }

  if (rel === 'src/fx/fxHooks.js') {
    code = replaceOnce(code,
      'this.fx.flickCurtain?.(_v, _dir, a.color, a.weapon?.flickSpreadDeg || 50);',
      'this.fx.flickCurtain?.(_v, _dir, a.color, a.weapon?.flickSpreadDeg || 50, rollerCurtainSources(this.G, a, this.fx));',
      'roller visual selection');
    return "import { rollerCurtainSources } from '../../patches/local-quality/roller-visual.mjs';\n" + code;
  }

  if (rel === 'src/fx/fx.js') {
    code = replaceOnce(code,
      '  flickCurtain(pos, dir, color, spreadDeg = 50) {',
      '  flickCurtain(pos, dir, color, spreadDeg = 50, sources = null) {',
      'roller curtain context');
    const before = '      this._spawnDrop(pos.x + Math.sin(a) * 0.4, pos.y + (rand() - 0.3) * 0.4, pos.z + Math.cos(a) * 0.4, Math.sin(a) * cu * sp, Math.sin(up) * sp, Math.cos(a) * cu * sp, col, sz, 1.4, 1, 1.2, sz > 0.055 ? paint : 0);';
    code = replaceOnce(code, before,
      before.replace('this._spawnDrop', 'const drop = this._spawnDrop') +
      '\n      if (sources?.length) bindRollerDrop(this, drop, sources[i % sources.length]);',
      'non-scoring spray follows real projectile');
    code = replaceOnce(code,
      '      const a = yaw + (i - 1) * spread * 0.35;',
      '      const a = yaw + (i - 1) * (sources?.length ? 0 : spread) * 0.35;',
      'vertical centre puff axis');
    const puff = 'Math.sin(a) * 3, 1.0, Math.cos(a) * 3, this._colB, 0.2, 0.7, 0.4, 0.3, 4);';
    code = replaceOnce(code, puff,
      'Math.sin(a) * 3, 1.0, Math.cos(a) * 3, this._colB, sources?.length ? 0.12 : 0.2, sources?.length ? 0.3 : 0.7, sources?.length ? 0.16 : 0.4, 0.3, 4);',
      'vertical puff silhouette');
    code = replaceOnce(code,
      '    const i3 = i * 3, i8 = i * 8;\n    this.dP[i3] = px;',
      '    if (this._qualityDropSource) this._qualityDropSource[i] = null;\n' +
      '    const i3 = i * 3, i8 = i * 8;\n    this.dP[i3] = px;',
      'drop recycle link reset');
    code = replaceOnce(code,
      '    const last = --this.dN;',
      '    const last = --this.dN;\n' +
      '    if (this._qualityDropSource) {\n' +
      '      this._qualityDropSource[i] = this._qualityDropSource[last];\n' +
      '      this._qualityDropGeneration[i] = this._qualityDropGeneration[last];\n' +
      '      this._qualityDropSource[last] = null;\n' +
      '    }',
      'drop compaction links');
    code = replaceOnce(code,
      '    const col = this.collider;\n    for (let i = 0; i < this.dN; i++) {\n      const i3 = i * 3, i8 = i * 8;\n      A[i8 + 1] += dt;\n      if (A[i8 + 1] >= A[i8 + 2]) { this._killDrop(i); i--; continue; }\n      const drag = 1 - 0.35 * dt;',
      '    const col = this.collider, drag = 1 - 0.35 * dt;\n    for (let i = 0; i < this.dN; i++) {\n      const i3 = i * 3, i8 = i * 8;\n      A[i8 + 1] += dt;\n      if (A[i8 + 1] >= A[i8 + 2]) { this._killDrop(i); i--; continue; }',
      'hoist droplet drag outside per-droplet loop');
    code = replaceOnce(code,
      '      const vx = Vv[i3], vy = Vv[i3 + 1], vz = Vv[i3 + 2];',
      '      const source = this._qualityDropSource?.[i];\n' +
      '      const linked = source && !source._qualityDead && source._qualityGeneration === this._qualityDropGeneration[i];\n' +
      '      const vx = linked ? source.vel.x : Vv[i3], vy = linked ? source.vel.y : Vv[i3 + 1], vz = linked ? source.vel.z : Vv[i3 + 2];',
      'roller render velocity');
    const positionLine = '      aP[i4] = P[i3]; aP[i4 + 1] = P[i3 + 1]; aP[i4 + 2] = P[i3 + 2]; aP[i4 + 3] = size * grow * fade;';
    code = replaceOnce(code, positionLine,
      '      if (linked) {\n' +
      '        const fraction = .25 + .75 * A[i8 + 5];\n' +
      '        aP[i4] = source.prev.x + (source.pos.x - source.prev.x) * fraction;\n' +
      '        aP[i4 + 1] = source.prev.y + (source.pos.y - source.prev.y) * fraction;\n' +
      '        aP[i4 + 2] = source.prev.z + (source.pos.z - source.prev.z) * fraction;\n' +
      '      } else { aP[i4] = P[i3]; aP[i4 + 1] = P[i3 + 1]; aP[i4 + 2] = P[i3 + 2]; }\n' +
      '      aP[i4 + 3] = source && !linked ? 0 : size * grow * fade;',
      'roller render position');
    code = replaceOnce(code,
      '    this.dN = 0; this.dGeo.instanceCount = 0;',
      '    this._qualityDropSource?.fill(null);\n' +
      '    if (this._qualityCurtainSources) this._qualityCurtainSources.length = 0;\n' +
      '    this.dN = 0; this.dGeo.instanceCount = 0;',
      'drop stage reset');
    return "import { bindRollerDrop } from '../../patches/local-quality/roller-visual.mjs';\n" + code;
  }

  // #678: the DeviceMotion/DeviceOrientation axis conversion was a *player-space* construction, not the
  // Splatoon 3 World Orientation mapping. Three separate defects lived in one block:
  //   1. the yaw projection dropped the screen-x gravity term gx*px, so real world yaw vanished in
  //      every rolled/landscape pose and pure roll was reported as yaw;
  //   2. the result was then scaled by a player-space 1.41 magnitude relax and capped against the
  //      local hypot(py, pz), so angular velocity ORTHOGONAL to world vertical still became camera yaw;
  //   3. pitch = px unconditionally, so pitch ignored gravity entirely and never reduced at bank.
  // The whole block becomes one world-orientation projection. The gx*px term is retained because it
  // falls out of the correct complete projection, not as a cherry-picked partial; the 1.41 relax and
  // the local magnitude cap are removed because they are precisely the player-space construction the
  // Issue rejects. Sensitivity (sens / gyroTurnDeg / _gain), inversion, every smoothing and filter
  // coefficient, _calibrate/_rrScale and the resync/dropout lifecycle below are untouched, and
  // inkwave-public/ is never edited.
  if (rel === 'src/core/gyro.js') {
    code = replaceOnce(code,
      "import { screenAngle } from './device.js';",
      "import { screenAngle as deviceScreenAngle } from './device.js';\n" +
      "import { sensorScreenAngle } from '../../patches/local-quality/screen-angle.mjs';\n" +
      'const screenAngle = () => sensorScreenAngle(globalThis, deviceScreenAngle);',
      'gyro sensor-frame screen angle');
    code = replaceOnce(code, `    const d = this._down;
    const gy = d[0] * s + d[1] * c, gz = d[2];
    const gl = Math.hypot(d[0] * c - d[1] * s, gy, gz) || 1;
    // player-space yaw: the part of the turn around real vertical, allowed to borrow from roll (±45° relax)
    const worldYaw = -(gy * py + gz * pz) / gl;
    const yawAxes = Math.hypot(py, pz);
    let yaw = Math.sign(worldYaw) * Math.min(Math.abs(worldYaw) * 1.41, yawAxes);
    let pitch = px;`, `    const d = this._down;
    const gx = d[0] * c - d[1] * s, gy = d[0] * s + d[1] * c, gz = d[2];
    const gl = Math.hypot(gx, gy, gz) || 1;
    const ux = gx / gl, uy = gy / gl, uz = gz / gl;              // unit earth-down, in screen space
    // World Orientation: one projection of the whole screen-space omega. yaw is the turn about real
    // vertical and nothing else - no player-space 1.41 magnitude borrow, no hypot(py, pz) cap, so
    // angular velocity orthogonal to gravity can no longer become camera yaw.
    let yaw = -(px * ux + py * uy + pz * uz);
    // pitch: the device pitch axis (screen-right) with its gravity component removed, i.e. the
    // world-horizontal direction nearest it. Exactly px while gravity is perpendicular to screen-right
    // (flat / upright portrait); reduced and mixed as the device banks.
    const hx = 1 - ux * ux, hy = -ux * uy, hz = -ux * uz;       // = e_x - (e_x . u) u
    const hl = Math.hypot(hx, hy, hz);
    let pitch;
    if (hl > 1e-6) pitch = (px * hx + py * hy + pz * hz) / hl;
    else {
      // Gravity lies along screen-right: the screen plane is vertical, so the device pitch axis has no
      // world-horizontal part and gravity alone cannot define the camera pitch axis. Deterministic
      // documented fallback: screen-up with gravity removed. Splatoon 3 does not publish its behaviour
      // in this band, so it stays explicitly UNQUANTIFIED and is not a Nintendo constant.
      const ex = -uy * ux, ey = 1 - uy * uy, ez = -uy * uz;
      pitch = (px * ex + py * ey + pz * ez) / (Math.hypot(ex, ey, ez) || 1);
    }`, 'gyro world-orientation axis mapping');
  }

  if (rel === 'src/core/gyro.js') {
    return "import { installGyroQuality } from '../../patches/local-quality/gyro.mjs';\n" + code +
      '\ninstallGyroQuality(Gyro, screenAngle);\n';
  }

  if (rel === 'src/game/cameraRig.js') {
    code = replaceOnce(code, `    const closeK = clamp((2.8 - this.curDist) / 1.8, 0, 1);
    let shT = 0.55 * closeK * closeK * (3 - 2 * closeK);
    if (shT > 0.01 && G.physics) {
      const hr = G.physics.raycast(cam.position, _right, shT + 0.25, _hit, true);
      if (hr.hit) shT = Math.max(0, hr.dist - 0.25);
    }
    this.shoulder = damp(this.shoulder || 0, shT, 8, dt);
    if (this.shoulder > 1e-3) cam.position.addScaledVector(_right, this.shoulder);`, `    const closeK = clamp((2.8 - this.curDist) / 1.8, 0, 1);
    const SH0 = 0.28;   // persistent right-shoulder framing; not a pinned S3 value
    let shT = SH0 + (0.55 - SH0) * closeK * closeK * (3 - 2 * closeK);
    let shMax = Infinity;
    if (shT > 0.01 && G.physics) {
      const hr = G.physics.raycast(cam.position, _right, Math.max(shT, this.shoulder || 0) + 0.25, _hit, true);
      if (hr.hit) { shMax = Math.max(0, hr.dist - 0.25); shT = Math.min(shT, shMax); }
    }
    this.shoulder = damp(this.shoulder || 0, shT, 8, dt);
    if (this.shoulder > shMax) this.shoulder = shMax;
    if (this.shoulder > 1e-3) cam.position.addScaledVector(_right, this.shoulder);`, 'camera persistent shoulder framing and wall-transition clearance');
  }

  if (rel === 'src/game/actor.js') {
    code = replaceOnce(code, "    this.character.onEvent = (name, data) => emit('actor:' + name, { actor: this, surface: this.groundTeam, ...(data || {}) });",
      "    const characterEventOwner = this.character;\n    this.character.onEvent = (name, data) => {\n      const groundMemoLease = characterEventOwner._oobPauseGroundMemo?.();\n      try { return emit('actor:' + name, { actor: this, surface: this.groundTeam, ...(data || {}) }); }\n      finally { characterEventOwner._oobResumeGroundMemo?.(groundMemoLease); }\n    };",
      'invalidate native ground memo across synchronous Character event listeners');
    code = replaceOnce(code, '    ch.update(dt, a);',
      '    a.remote = this.remote === true;\n    ch.update(dt, a);',
      'carry actor authority into Character presentation budget');
  }

  if (rel === 'src/game/character.js') {
    // Offline bot projectiles read weapon.muzzle from the live rig. Preserve
    // the pelvis/torso/arm/weapon transform path every simulation tick, but
    // skip leg joint IK and the decorative tail which cannot affect that rig.
    code = replaceOnce(code,
      '    const hyw = P[HIPS + 1];\n    for (let i = 0; i < 2; i++) {\n      const leg = i === 0 ? this.limbs.legL : this.limbs.legR, sd = i === 0 ? 1 : -1;',
      '    const hyw = P[HIPS + 1];\n    if (!this._oobPoseTailSkip || this.replant || !this.feetValid) for (let i = 0; i < 2; i++) {\n      const leg = i === 0 ? this.limbs.legL : this.limbs.legR, sd = i === 0 ? 1 : -1;',
      'skip stable offscreen leg-joint IK while retaining replant transitions');
    code = replaceOnce(code,
      '    const lv = this.lifeLv;\n    // ---- face',
      '    if (this._oobPoseTailSkip && ((!this.replant && this.feetValid) || (this.sourceMotion?.active && this.sourceMotion.grounded && this.sourceMotion.activationTime >= 0.12))) {\n      this._headQW.copy(B.head.quaternion); this._headSet = true;\n      for (const f of this.feet) f.dispOK = false;\n      if (this.sourceMotion?.active) { this.sourceMotion.finalState = this.sourceMotion.state; this.sourceMotion._renderedPoseFromBones = true; }\n      this._oobPoseTailSkipped = true;\n      return; // weapon rig is current; rebuild display-only state before the next replant.\n    }\n    const lv = this.lifeLv;\n    // ---- face',
      'skip stable offscreen decorative pose tail after authoritative weapon rig');
  }

  return code;
}


function adaptEnginePerformanceHotpaths(rel, code, replaceOnce) {
  if (rel === 'src/game/actor.js') {
    if (code.includes('_integrateMovementStep(dt, isSquid, jumped) {')) {
      code = replaceOnce(code,
        '  _integrateMovementStep(dt, isSquid, jumped) {\n    const P = PLAYER;',
        '  _integrateMovementStep(dt, isSquid, jumped) {\n    if (this._stationaryRangeDummy && this.grounded && !jumped && !isSquid && !this.climbing && !this.superJumpState && this.vel.x === 0 && this.vel.y === 0 && this.vel.z === 0 && this.ground.hit) { this.airTime = 0; return; }\n    const P = PLAYER;',
        'skip stationary practice-range dummy collision and 9-ray ground probes once settled');
    }
  }

  if (rel === 'src/game/character.js') {
    if (code.includes('const _sourceLegsOwnPose = !!(this.sourceMotion?.active')) {
      code = replaceOnce(code,
        '    const _sourceLegsOwnPose = !!(this.sourceMotion?.active && this.sourceMotion.pose &&\n      this.sourceMotion.activationPose && this.sourceMotion.activationTime >= 0.12);',
        '    if (this.sourceMotion?._renderedPoseFromBones && this.sourceMotion.state === \'air\' && !this.sourceMotion.manual && this.sourceMotion.finalState !== \'air\') this.sourceMotion._syncRenderedPose();\n    const _sourceLegsOwnPose = !!(this.sourceMotion?.active && this.sourceMotion.pose &&\n      this.sourceMotion.activationPose && this.sourceMotion.activationTime >= 0.12);',
        'lazily snapshot previous frame renderedPose only on air transition entry');
    }
  }

  if (rel === 'src/game/character-face.js') {
    code = replaceOnce(code,
      '    const key = (x, y, z) => (x + 1024) + (y + 1024) * 2048 + (z + 1024) * 4194304;',
      '    const key = (x, y, z) => x >= -512 && x < 512 && y >= -512 && y < 512 && z >= -512 && z < 512 ? ((x + 512) | ((y + 512) << 10) | ((z + 512) << 20)) : String(x) + "," + y + "," + z;',
      'pack bakeAO spatial hash key into 30-bit Smi integer');
  }

  if (rel === 'src/game/character-outfit.js' && !code.includes('const ix = Math.floor(x / cell), iy = Math.floor(y / cell), iz = Math.floor(z / cell);')) {
    code = replaceOnce(code,
      '      const key = `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)},${ax}`;',
      '      const ix = Math.floor(x / cell), iy = Math.floor(y / cell), iz = Math.floor(z / cell);\n      const key = ix >= -256 && ix < 256 && iy >= -256 && iy < 256 && iz >= -256 && iz < 256 ? (((ix + 256) << 21) | ((iy + 256) << 12) | ((iz + 256) << 3) | ax) : String(ix) + "," + iy + "," + iz + "," + ax;',
      'pack bakeBodyAO emitter cluster key into 30-bit Smi integer');
    code = replaceOnce(code,
      `          const dot = nx * vx + ny * vy + nz * vz;
          if (dot <= 0.02 * Math.sqrt(d2)) continue;
          const d = Math.sqrt(d2), cr = dot / d;`,
      `          const dot = nx * vx + ny * vy + nz * vz;
          if (dot <= 0) continue;
          const d = Math.sqrt(d2);
          if (dot <= 0.02 * d) continue;
          const cr = dot / d;`,
      'reject back-facing emitters before sqrt and reuse d in bakeBodyAO');
  }

  if (rel === 'src/game/character-lod.js' && !code.includes('function clusterTopology(src, cell, sigs)')) {
    code = replaceOnce(code,
      'const _farCache = new WeakMap();',
      `const _farCache = new WeakMap();
const _vtxSigCache = new WeakMap();
function getVertexSigs(src) {
  let sigs = _vtxSigCache.get(src);
  if (sigs) return sigs;
  const A = src.attributes, P = A.position, n = P.count;
  const SI = A.skinIndex, SW = A.skinWeight, EX = A.aEx, CL = A.aCloth, TI = A.aTint;
  const siArr = SI && !SI.normalized && !SI.isInterleavedBufferAttribute && SI.itemSize === 4 ? SI.array : null;
  const swArr = SW && !SW.normalized && !SW.isInterleavedBufferAttribute && SW.itemSize === 4 ? SW.array : null;
  const exArr = EX && !EX.normalized && !EX.isInterleavedBufferAttribute ? EX.array : null, exS = EX ? EX.itemSize : 0;
  const clArr = CL && !CL.normalized && !CL.isInterleavedBufferAttribute ? CL.array : null, clS = CL ? CL.itemSize : 0;
  const tiArr = TI && !TI.normalized && !TI.isInterleavedBufferAttribute ? TI.array : null, tiS = TI ? TI.itemSize : 0;
  sigs = new Int32Array(n);
  const dMap = new Map(), rareSigs = new Map();
  let nextRareSig = -1;
  for (let i = 0; i < n; i++) {
    let dom = 0;
    if (siArr && swArr) {
      const i4 = i * 4;
      let bw = swArr[i4]; dom = siArr[i4];
      if (swArr[i4 + 1] > bw) { bw = swArr[i4 + 1]; dom = siArr[i4 + 1]; }
      if (swArr[i4 + 2] > bw) { bw = swArr[i4 + 2]; dom = siArr[i4 + 2]; }
      if (swArr[i4 + 3] > bw) { bw = swArr[i4 + 3]; dom = siArr[i4 + 3]; }
    } else if (SI && SW) {
      let bw = -1; for (let k = 0; k < 4; k++) { const w = SW.getComponent(i, k); if (w > bw) { bw = w; dom = SI.getComponent(i, k); } }
    }
    // Preserve every original material/tint distinction. Packed integers are
    // collision-free only inside the common signed-byte attribute domain.
    const exV = EX ? Math.round(exArr ? exArr[i * exS] : EX.getX(i)) : 0;
    const clX = CL ? Math.round(clArr ? clArr[i * clS] : CL.getX(i)) : 0;
    const clY = CL ? Math.round(clArr ? clArr[i * clS + 1] : CL.getY(i)) : 0;
    const tiRaw = TI ? (tiArr ? tiArr[i * tiS] : TI.getX(i)) : 0;
    const tiV = tiRaw <= -1.5 ? Math.round(tiRaw) : 0;
    const fits = exV >= -128 && exV <= 127 && clX >= -128 && clX <= 127 && clY >= -128 && clY <= 127 && tiV >= -128 && tiV <= 127;
    const dKey = fits ? (((exV + 128) << 24) | ((clX + 128) << 16) | ((clY + 128) << 8) | (tiV + 128)) : String(exV) + ':' + clX + ':' + clY + ':' + tiV;
    let dId = dMap.get(dKey);
    if (dId === undefined) { dId = dMap.size; dMap.set(dKey, dId); }
    // 16 descriptor bits, not 8. Rare overflow signatures get negative IDs.
    if (dId < 65536 && Number.isInteger(dom) && dom >= 0 && dom < 16384) sigs[i] = (dom << 16) | dId;
    else {
      const rareKey = String(dom) + ':' + dId;
      let rare = rareSigs.get(rareKey);
      if (rare === undefined) { rare = nextRareSig--; rareSigs.set(rareKey, rare); }
      sigs[i] = rare;
    }
  }
  _vtxSigCache.set(src, sigs);
  return sigs;
}
let _htSize = 1 << 17, _htMask = _htSize - 1;
let _htStamp = null, _htK1 = null, _htK2 = null, _htVal = null; // allocate on first LOD use, not on page startup
let _htGen = 1, _scratchCap = 0, _vc, _rx, _ry, _rz, _sx, _sy, _sz, _cn;
const _lodTris = [], _lodCorners = [];
function ensureLodScratch(n, triangleCount) {
  // A full hash table otherwise loops forever. Grow only for exceptional meshes.
  const needed = Math.max(n, triangleCount);
  if (!_htStamp || needed >= _htSize) {
    while (_htSize <= needed) _htSize *= 2;
    _htMask = _htSize - 1;
    _htStamp = new Int32Array(_htSize); _htK1 = new Int32Array(_htSize); _htK2 = new Int32Array(_htSize); _htVal = new Int32Array(_htSize);
    _htGen = 1;
  }
  if (n <= _scratchCap) return;
  // Typical 35k-vertex actors keep their 64k capacity; small meshes no longer
  // reserve the same memory as a full actor. Very large meshes grow exactly.
  let cap = 1024;
  while (cap < n && cap < 65536) cap *= 2;
  _scratchCap = Math.max(n, cap);
  _vc = new Int32Array(_scratchCap); _rx = new Float32Array(_scratchCap); _ry = new Float32Array(_scratchCap); _rz = new Float32Array(_scratchCap);
  _sx = new Float64Array(_scratchCap); _sy = new Float64Array(_scratchCap); _sz = new Float64Array(_scratchCap); _cn = new Int32Array(_scratchCap);
}
function clusterTopology(src, cell, sigs) {
  const A = src.attributes, P = A.position, n = P.count, N = A.normal;
  const src3 = src.index ? src.index.array : null, nt = (src3 ? src3.length : n) / 3;
  ensureLodScratch(n, nt);
  const pArr = !P.normalized && !P.isInterleavedBufferAttribute && P.itemSize === 3 ? P.array : null;
  const nArr = N && !N.normalized && !N.isInterleavedBufferAttribute && N.itemSize === 3 ? N.array : null, inv = 1 / cell;
  const vc = _vc, rx = _rx, ry = _ry, rz = _rz, stamp = _htStamp, hk1 = _htK1, hk2 = _htK2, hval = _htVal;
  let overflow = null;
  if (_htGen > 0x7ffffff0) { stamp.fill(0); _htGen = 1; }
  let gen = ++_htGen, nc = 0;
  for (let i = 0; i < n; i++) {
    const i3 = i * 3, x = pArr ? pArr[i3] : P.getX(i), y = pArr ? pArr[i3 + 1] : P.getY(i), z = pArr ? pArr[i3 + 2] : P.getZ(i);
    const nx = N ? (nArr ? nArr[i3] : N.getX(i)) : 0, ny = N ? (nArr ? nArr[i3 + 1] : N.getY(i)) : 0, nz = N ? (nArr ? nArr[i3 + 2] : N.getZ(i)) : 0;
    const fx = Math.floor(x * inv), fy = Math.floor(y * inv), fz = Math.floor(z * inv);
    // Avoid 10-bit wraparound merging distant surfaces. Overflow uses a rare
    // string-key path while ordinary meshes retain the allocation-free hash.
    if (fx < -512 || fx >= 512 || fy < -512 || fy >= 512 || fz < -512 || fz >= 512) {
      if (!overflow) overflow = new Map();
      const key = String(fx) + ',' + fy + ',' + fz + ',' + sigs[i];
      let c = overflow.get(key);
      if (c === undefined) { c = nc++; overflow.set(key, c); rx[c] = nx; ry[c] = ny; rz[c] = nz; }
      else if (N && nx * rx[c] + ny * ry[c] + nz * rz[c] < -0.09) {
        const back = key + '#'; let other = overflow.get(back);
        if (other === undefined) { other = nc++; overflow.set(back, other); rx[other] = nx; ry[other] = ny; rz[other] = nz; }
        c = other;
      }
      vc[i] = c;
      continue;
    }
    const k1 = ((fx + 512) << 20) | ((fy + 512) << 10) | (fz + 512), k2 = sigs[i] << 1;
    let h = (Math.imul(k1 ^ Math.imul(k2, 0x9e3779b1), 0x85ebca6b) >>> 0) & _htMask, c = -1;
    while (stamp[h] === gen) { if (hk1[h] === k1 && hk2[h] === k2) { c = hval[h]; break; } h = (h + 1) & _htMask; }
    if (c === -1) {
      c = nc++; stamp[h] = gen; hk1[h] = k1; hk2[h] = k2; hval[h] = c;
      rx[c] = nx; ry[c] = ny; rz[c] = nz;
    } else if (N && nx * rx[c] + ny * ry[c] + nz * rz[c] < -0.09) {
      const k2b = k2 | 1;
      let h2 = (Math.imul(k1 ^ Math.imul(k2b, 0x9e3779b1), 0x85ebca6b) >>> 0) & _htMask, c2 = -1;
      while (stamp[h2] === gen) { if (hk1[h2] === k1 && hk2[h2] === k2b) { c2 = hval[h2]; break; } h2 = (h2 + 1) & _htMask; }
      if (c2 === -1) {
        c2 = nc++; stamp[h2] = gen; hk1[h2] = k1; hk2[h2] = k2b; hval[h2] = c2;
        rx[c2] = nx; ry[c2] = ny; rz[c2] = nz;
      }
      c = c2;
    }
    vc[i] = c;
  }
  gen = ++_htGen;
  const tris = _lodTris, sourceCorners = _lodCorners, wantCorners = !!(A.aMat && A.color);
  tris.length = 0; sourceCorners.length = 0;
  const wideTris = nc > 65535 ? new Set() : null;
  for (let t = 0; t < nt; t++) {
    const t3 = t * 3, i0 = src3 ? src3[t3] : t3, i1 = src3 ? src3[t3 + 1] : t3 + 1, i2 = src3 ? src3[t3 + 2] : t3 + 2;
    const a = vc[i0], b = vc[i1], c = vc[i2];
    if (a === b || b === c || a === c) continue;
    let u, v, w;
    if (a <= b && a <= c) { u = a; v = b; w = c; }
    else if (b <= a && b <= c) { u = b; v = c; w = a; }
    else { u = c; v = a; w = b; }
    if (wideTris) {
      const key = String(u) + ',' + v + ',' + w;
      if (wideTris.has(key)) continue;
      wideTris.add(key);
    } else {
      const tk1 = (u << 16) | v, tk2 = w;
      let h = (Math.imul(tk1 ^ Math.imul(tk2, 0x9e3779b1), 0x85ebca6b) >>> 0) & _htMask, dup = false;
      while (stamp[h] === gen) { if (hk1[h] === tk1 && hk2[h] === tk2) { dup = true; break; } h = (h + 1) & _htMask; }
      if (dup) continue;
      stamp[h] = gen; hk1[h] = tk1; hk2[h] = tk2;
    }
    tris.push(a, b, c);
    if (wantCorners) sourceCorners.push(i0, i1, i2);
  }
  return { nc, tris, sourceCorners };
}`,
      'cache vertex signature and use flat Int32Array hash table for clusterTopology');
    code = replaceOnce(code,
      `export function clusterDecimate(src, cell) {
  const A = src.attributes, P = A.position, n = P.count;
  const N = A.normal, SI = A.skinIndex, SW = A.skinWeight, EX = A.aEx, CL = A.aCloth, TI = A.aTint;
  const inv = 1 / cell;
  const key2c = new Map(), vc = new Int32Array(n);
  const sx = [], sy = [], sz = [], cn = [], rx = [], ry = [], rz = [];
  const newC = (key, i) => {
    const c = cn.length; key2c.set(key, c); sx.push(0); sy.push(0); sz.push(0); cn.push(0);
    rx.push(N ? N.getX(i) : 0); ry.push(N ? N.getY(i) : 0); rz.push(N ? N.getZ(i) : 0);
    return c;
  };
  for (let i = 0; i < n; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    let dom = 0;
    if (SI && SW) { let bw = -1; for (let k = 0; k < 4; k++) { const w = SW.getComponent(i, k); if (w > bw) { bw = w; dom = SI.getComponent(i, k); } } }
    let d = '';
    if (EX) d += Math.round(EX.getX(i));
    if (CL) d += ':' + Math.round(CL.getX(i)) + '.' + Math.round(CL.getY(i));
    if (TI) { const t = TI.getX(i); d += ':' + (t <= -1.5 ? Math.round(t) : 0); }
    const key = \`\${Math.floor(x * inv)},\${Math.floor(y * inv)},\${Math.floor(z * inv)},\${dom},\${d}\`;
    let c = key2c.get(key);
    if (c === undefined) c = newC(key, i);
    // a member facing away from the cluster's first normal (the other face of a thin shell, a > 95° crease) gets its own
    // cluster — smooth curvature never splits, so the count stays low while sheets keep both faces
    else if (N && N.getX(i) * rx[c] + N.getY(i) * ry[c] + N.getZ(i) * rz[c] < -0.09) { const k2 = key + '#'; c = key2c.get(k2); if (c === undefined) c = newC(k2, i); }
    vc[i] = c; sx[c] += x; sy[c] += y; sz[c] += z; cn[c]++;
  }
  const nc = cn.length;
  // representative = member nearest the centroid
  const rep = new Int32Array(nc).fill(-1), rd = new Float64Array(nc).fill(Infinity);
  for (let i = 0; i < n; i++) {
    const c = vc[i], k = 1 / cn[c];
    const dx = P.getX(i) - sx[c] * k, dy = P.getY(i) - sy[c] * k, dz = P.getZ(i) - sz[c] * k, d = dx * dx + dy * dy + dz * dz;
    if (d < rd[c]) { rd[c] = d; rep[c] = i; }
  }
  const out = new THREE.BufferGeometry();
  for (const name in A) {
    const a = A[name], s = a.itemSize, arr = new a.array.constructor(nc * s);
    for (let c = 0; c < nc; c++) { const r = rep[c]; for (let k = 0; k < s; k++) arr[c * s + k] = a.getComponent(r, k); }
    out.setAttribute(name, new THREE.BufferAttribute(arr, s, a.normalized));
  }
  if (N) {
    const acc = new Float32Array(nc * 3);
    for (let i = 0; i < n; i++) { const c = vc[i] * 3; acc[c] += N.getX(i); acc[c + 1] += N.getY(i); acc[c + 2] += N.getZ(i); }
    const on = out.attributes.normal;
    for (let c = 0; c < nc; c++) {
      const x = acc[c * 3], y = acc[c * 3 + 1], z = acc[c * 3 + 2], l = Math.hypot(x, y, z);
      if (l > 0.3 * cn[c]) on.setXYZ(c, x / l, y / l, z / l);
    }
  }
  // triangles: remap, drop collapsed ones and exact duplicates (orientation kept: both faces of a sheet survive)
  const src3 = src.index ? src.index.array : null, nt = (src3 ? src3.length : n) / 3;
  const tris = [], sourceCorners = [], seen = new Set();
  for (let t = 0; t < nt; t++) {
    const a = vc[src3 ? src3[t * 3] : t * 3], b = vc[src3 ? src3[t * 3 + 1] : t * 3 + 1], c = vc[src3 ? src3[t * 3 + 2] : t * 3 + 2];
    if (a === b || b === c || a === c) continue;
    const m = Math.min(a, b, c), key = m === a ? \`\${a},\${b},\${c}\` : m === b ? \`\${b},\${c},\${a}\` : \`\${c},\${a},\${b}\`;
    if (seen.has(key)) continue;
    seen.add(key); tris.push(a, b, c);
    if (A.aMat && A.color) sourceCorners.push(src3 ? src3[t * 3] : t * 3, src3 ? src3[t * 3 + 1] : t * 3 + 1, src3 ? src3[t * 3 + 2] : t * 3 + 2);
  }`,
      `export function clusterDecimate(src, cell, precomputed = null) {
  const A = src.attributes, P = A.position, n = P.count, N = A.normal;
  const top = precomputed || clusterTopology(src, cell, getVertexSigs(src));
  const { nc, tris, sourceCorners } = top;
  const pArr = !P.normalized && !P.isInterleavedBufferAttribute && P.itemSize === 3 ? P.array : null;
  const nArr = N && !N.normalized && !N.isInterleavedBufferAttribute && N.itemSize === 3 ? N.array : null;
  const vc = _vc, sx = _sx, sy = _sy, sz = _sz, cn = _cn;
  for (let c = 0; c < nc; c++) { sx[c] = 0; sy[c] = 0; sz[c] = 0; cn[c] = 0; }
  for (let i = 0; i < n; i++) {
    const c = vc[i], i3 = i * 3;
    sx[c] += pArr ? pArr[i3] : P.getX(i); sy[c] += pArr ? pArr[i3 + 1] : P.getY(i); sz[c] += pArr ? pArr[i3 + 2] : P.getZ(i); cn[c]++;
  }
  const rep = new Int32Array(nc).fill(-1), rd = new Float64Array(nc).fill(Infinity);
  for (let i = 0; i < n; i++) {
    const c = vc[i], k = 1 / cn[c], i3 = i * 3;
    const dx = (pArr ? pArr[i3] : P.getX(i)) - sx[c] * k, dy = (pArr ? pArr[i3 + 1] : P.getY(i)) - sy[c] * k, dz = (pArr ? pArr[i3 + 2] : P.getZ(i)) - sz[c] * k, d = dx * dx + dy * dy + dz * dz;
    if (d < rd[c]) { rd[c] = d; rep[c] = i; }
  }
  const out = new THREE.BufferGeometry();
  for (const name in A) {
    const a = A[name], s = a.itemSize, srcArr = !a.normalized && !a.isInterleavedBufferAttribute ? a.array : null;
    const arr = new a.array.constructor(nc * s);
    if (srcArr) {
      for (let c = 0; c < nc; c++) { const r = rep[c] * s, cs = c * s; for (let k = 0; k < s; k++) arr[cs + k] = srcArr[r + k]; }
    } else {
      for (let c = 0; c < nc; c++) { const r = rep[c]; for (let k = 0; k < s; k++) arr[c * s + k] = a.getComponent(r, k); }
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, s, a.normalized));
  }
  if (N) {
    const acc = new Float32Array(nc * 3);
    for (let i = 0; i < n; i++) { const c = vc[i] * 3, i3 = i * 3; acc[c] += nArr ? nArr[i3] : N.getX(i); acc[c + 1] += nArr ? nArr[i3 + 1] : N.getY(i); acc[c + 2] += nArr ? nArr[i3 + 2] : N.getZ(i); }
    const onArr = out.attributes.normal.array;
    for (let c = 0; c < nc; c++) {
      const c3 = c * 3, x = acc[c3], y = acc[c3 + 1], z = acc[c3 + 2], l = Math.hypot(x, y, z);
      if (l > 0.3 * cn[c]) { onArr[c3] = x / l; onArr[c3 + 1] = y / l; onArr[c3 + 2] = z / l; }
    }
  }`,
      'use clusterTopology and direct typed-array copy in clusterDecimate');
    code = replaceOnce(code,
      `  let cell = 0.018;
  let g = clusterDecimate(geo, cell);
  for (let it = 0; it < 3 && triCount(g) > target * 1.12; it++) {
    cell *= Math.sqrt(triCount(g) / target) * 1.02;
    g.dispose(); g = clusterDecimate(geo, cell);
  }`,
      `  const sigs = getVertexSigs(geo);
  let cell = 0.018;
  let top = clusterTopology(geo, cell, sigs);
  for (let it = 0; it < 3 && (top.tris.length / 3) > target * 1.12; it++) {
    cell *= Math.sqrt((top.tris.length / 3) / target) * 1.02;
    top = clusterTopology(geo, cell, sigs);
  }
  const g = clusterDecimate(geo, cell, top);`,
      'solve cell size via topology-only pass before building final far BufferGeometry');
  }

  if (rel === 'src/game/motion/retarget.js') {
    code = replaceOnce(code,
      ` add(target,source,sourceChild,targetChild) {
  const bone=this.character.bones[target],i=this.bank.index[source],j=this.bank.index[sourceChild];
  if(!bone||i===undefined)return;
  const entry={target,source,bone,i,j,correction:new THREE.Quaternion(),restSourceQ:this.bank.rest.wq[i].clone().invert(),dir:null};
  if(j!==undefined&&this.character.rest[targetChild]){
   entry.dir=this.character.rest[targetChild].clone().sub(this.character.rest[target]).normalize();
   const sourceDir=this.bank.rest.wp[j].clone().sub(this.bank.rest.wp[i]).normalize();
   entry.correction.setFromUnitVectors(entry.dir,sourceDir);
  }
  this.entries.push(entry);this.byTarget.set(target,entry);
 }`,
      ` add(target,source,sourceChild,targetChild) {
  const bone=this.character.bones[target],i=this.bank.index[source],j=this.bank.index[sourceChild];
  if(!bone||i===undefined)return;
  const isHips=target==='hips';
  const isUpper=!isHips&&!target.startsWith('thigh')&&!target.startsWith('shin')&&!target.startsWith('foot');
  const parentName=bone.parent?.name;
  const restOffset=(!isHips&&this.character.rest[parentName]&&this.character.rest[target])?this.character.rest[target].clone().sub(this.character.rest[parentName]):null;
  const worldQ=this.worldQ.get(target)||null;
  const parentWorldQ=parentName?(this.worldQ.get(parentName)||null):null;
  const entry={target,source,bone,i,j,isHips,isUpper,restOffset,worldQ,parentWorldQ,correction:new THREE.Quaternion(),restSourceQ:this.bank.rest.wq[i].clone().invert(),dir:null};
  if(j!==undefined&&this.character.rest[targetChild]){
   entry.dir=this.character.rest[targetChild].clone().sub(this.character.rest[target]).normalize();
   const sourceDir=this.bank.rest.wp[j].clone().sub(this.bank.rest.wp[i]).normalize();
   entry.correction.setFromUnitVectors(entry.dir,sourceDir);
  }
  this.entries.push(entry);this.byTarget.set(target,entry);
 }`,
      'prebind worldQ, parentWorldQ, restOffset, and upper/hips flags on HumanRetarget entries');
    code = replaceOnce(code,
      ` setBoneWorld(bone,world) {
  const parent=this.worldQ.get(bone.parent?.name);
  if(parent)this.q2.copy(parent).invert().multiply(world);else this.q2.copy(world);
  bone.quaternion.copy(this.q2).normalize();this.worldQ.get(bone.name)?.copy(world);
 }
 apply(pose,{upper=true,aimPitch=0,rootScale=1,trajectory=pose,pelvisTrajectory=null}={}) {
  const c=this.character,B=c.bones,rest=this.bank.rest;this.locomotion=!!pelvisTrajectory;this.pelvisDelta.set(0,0,0);
  // Do not multiply the old procedural gait, lean and squash onto a complete source pose.
  c.kid.position.set(0,0,0);c.kid.quaternion.identity();c.kid.scale.setScalar(Math.max(0.001,rootScale));
  this.aim.setFromAxisAngle(X_AXIS,-clamp(aimPitch,-1,1.15));
  for(const entry of this.entries){
   const {target,bone,i,j,dir}=entry,isUpper=!target.startsWith('thigh')&&!target.startsWith('shin')&&!target.startsWith('foot')&&target!=='hips';
   if(!upper&&isUpper){c._kidXform(bone,this.p,this.q);this.worldQ.get(target).copy(this.q);continue;}
   if(target==='hips'){
    this.v.subVectors(pose.wp[i],rest.wp[i]);
    this.v.x*=this.lateralScale;this.v.y*=this.scale;this.v.z*=this.scale;
    bone.position.copy(c.rest.hips).add(this.v);
   }else{
    const parentName=bone.parent?.name;
    if(c.rest[parentName])bone.position.copy(c.rest[target]).sub(c.rest[parentName]);
   }
   // Swing/twist from the complete source FK, including helper joints and mirrored right bind frames.
   this.q.copy(pose.wq[i]).multiply(entry.restSourceQ).multiply(entry.correction);
   if(dir&&j!==undefined){
    this.v.copy(dir).applyQuaternion(this.q).normalize();this.v2.subVectors(pose.wp[j],pose.wp[i]);
    if(this.v2.lengthSq()>1e-12)this.q.premultiply(this.q3.setFromUnitVectors(this.v,this.v2.normalize()));
   }
   sourcePostureBone(this,target,this.q,dir,isUpper&&upper);
   if(isUpper&&upper)this.q.premultiply(this.aim);
   this.setBoneWorld(bone,this.q);bone.scale.set(1,1,1);
  }`,
      ` setBoneWorld(bone,world,entry=null) {
  const parent=entry?entry.parentWorldQ:this.worldQ.get(bone.parent?.name);
  if(parent)this.q2.copy(parent).invert().multiply(world);else this.q2.copy(world);
  bone.quaternion.copy(this.q2).normalize();
  if(entry){if(entry.worldQ)entry.worldQ.copy(world);}else this.worldQ.get(bone.name)?.copy(world);
 }
 _kidQuat(bone,outQ){
  const c=this.character;outQ.identity();
  for(let x=bone;x&&x!==c.kid;x=x.parent)outQ.premultiply(x.quaternion);
  return outQ;
 }
 apply(pose,{upper=true,aimPitch=0,rootScale=1,trajectory=pose,pelvisTrajectory=null}={}) {
  const c=this.character,B=c.bones,rest=this.bank.rest;this.locomotion=!!pelvisTrajectory;this.pelvisDelta.set(0,0,0);
  // Do not multiply the old procedural gait, lean and squash onto a complete source pose.
  c.kid.position.set(0,0,0);c.kid.quaternion.identity();c.kid.scale.setScalar(Math.max(0.001,rootScale));
  this.aim.setFromAxisAngle(X_AXIS,-clamp(aimPitch,-1,1.15));
  for(const entry of this.entries){
   const {target,bone,i,j,dir,isUpper,isHips,restOffset,worldQ}=entry;
   if(!upper&&isUpper){this._kidQuat(bone,this.q);if(worldQ)worldQ.copy(this.q);continue;}
   if(isHips){
    this.v.subVectors(pose.wp[i],rest.wp[i]);
    this.v.x*=this.lateralScale;this.v.y*=this.scale;this.v.z*=this.scale;
    bone.position.copy(c.rest.hips).add(this.v);
   }else if(restOffset){
    bone.position.copy(restOffset);
   }
   // Swing/twist from the complete source FK, including helper joints and mirrored right bind frames.
   this.q.copy(pose.wq[i]).multiply(entry.restSourceQ).multiply(entry.correction);
   if(dir&&j!==undefined){
    this.v.copy(dir).applyQuaternion(this.q).normalize();this.v2.subVectors(pose.wp[j],pose.wp[i]);
    if(this.v2.lengthSq()>1e-12)this.q.premultiply(this.q3.setFromUnitVectors(this.v,this.v2.normalize()));
   }
   sourcePostureBone(this,target,this.q,dir,isUpper&&upper);
   if(isUpper&&upper)this.q.premultiply(this.aim);
   this.setBoneWorld(bone,this.q,entry);bone.scale.set(1,1,1);
  }`,
      'use prebound worldQ, restOffset, and quaternion-only walk in HumanRetarget.apply');
    code = replaceOnce(code,
      "  this.v2.copy(this.targetHipOffset).applyQuaternion(this.worldQ.get('hips'));",
      "  this.v2.copy(this.targetHipOffset).applyQuaternion(this._hipsWorldQ||(this._hipsWorldQ=this.worldQ.get('hips')));",
      'cache hips worldQ reference in adaptPelvis');
    code = replaceOnce(code,
      "   this.q.copy(pose.wq[footIdx]).multiply(this.byTarget.get('foot'+label).restSourceQ);",
      "   this.q.copy(pose.wq[footIdx]).multiply(f.footRestSourceQ||(f.footRestSourceQ=this.byTarget.get('foot'+label).restSourceQ));",
      'cache foot restSourceQ reference in adaptLegFootpaths');
    code = replaceOnce(code,
      `    if(!headWorldReady){c._kidXform(c.bones.head,this.p,headWorldQ);headWorldReady=true;}
    this.q.premultiply(headWorldQ);
   }else this.q.copy(pose.wq[e.i]).multiply(e.restSourceQ);
   if(e.bone.parent===c.bones.head&&headWorldReady)this.q2.copy(headWorldQ);
   else c._kidXform(e.bone.parent,this.p,this.q2);`,
      `    if(!headWorldReady){this._kidQuat(c.bones.head,headWorldQ);headWorldReady=true;}
    this.q.premultiply(headWorldQ);
   }else this.q.copy(pose.wq[e.i]).multiply(e.restSourceQ);
   if(e.bone.parent===c.bones.head&&headWorldReady)this.q2.copy(headWorldQ);
   else this._kidQuat(e.bone.parent,this.q2);`,
      'use quaternion-only walk in applyAccessories');
    code = replaceOnce(code,
      '  this.pelvisDelta.set(0,lowering,0);c.bones.hips.position.add(this.pelvisDelta);c.kid.updateWorldMatrix(true,true);\n  for(let side=0;side<2;side++){',
      '  this.pelvisDelta.set(0,lowering,0);c.bones.hips.position.add(this.pelvisDelta);\n  if(c._oobPoseTailSkip){for(let side=0;side<2;side++){const f=this.contacts[side];c.feet[side].planted=f.locked;c.feet[side].sw=!f.locked;}return;}\n  c.kid.updateWorldMatrix(true,true);\n  for(let side=0;side<2;side++){',
      'skip offscreen post-pelvis leg IK and CCD clearance in HumanRetarget.ground');
    code = replaceOnce(code,
      '  c._kidXform(f.limb.end.parent,this.ccdA,this.ccdParent);',
      '  this._kidQuat(f.limb.end.parent,this.ccdParent);',
      'use quaternion-only walk in liftFreeFoot');
    code = replaceOnce(code,
      '   c._kidXform(f.limb.end,this.v2,f.endQ);',
      '   this._kidQuat(f.limb.end,f.endQ);',
      'use quaternion-only walk in protectTurningFeet');
  }

  if (rel === 'src/game/motion/body-balance.js' && !code.includes('this.rotationGainByIndex=bank.bones.map(')) {
    code = replaceOnce(code,
      "  this.rotationGain=new Map([['hip',HOST_BALANCE.pelvisRotation],['spine1',HOST_BALANCE.torsoRotation],['spine2',HOST_BALANCE.torsoRotation],['chest',HOST_BALANCE.torsoRotation],['neck',HOST_BALANCE.headRotation],['head',HOST_BALANCE.headRotation]]);",
      "  this.rotationGain=new Map([['hip',HOST_BALANCE.pelvisRotation],['spine1',HOST_BALANCE.torsoRotation],['spine2',HOST_BALANCE.torsoRotation],['chest',HOST_BALANCE.torsoRotation],['neck',HOST_BALANCE.headRotation],['head',HOST_BALANCE.headRotation]]);\n  this.rotationGainByIndex=bank.bones.map(b=>this.rotationGain.get(b.name));\n  this.hipIndex=bank.index.hip;",
      'precompute rotationGainByIndex in BodyBalance');
    code = replaceOnce(code,
      "   const b=this.bank.bones[i],rawGain=this.rotationGain.get(b.name),gain=rawGain===undefined?undefined:rawGain*(b.name==='hip'?1-.85*pivot:1)*(1-.78*clamp(strafe,0,1)),parent=b.parent;",
      "   const b=this.bank.bones[i],rawGain=this.rotationGainByIndex[i],gain=rawGain===undefined?undefined:rawGain*(i===this.hipIndex?1-.85*pivot:1)*(1-.78*clamp(strafe,0,1)),parent=b.parent;",
      'use direct array lookup for rotationGain in BodyBalance.apply');
    code = replaceOnce(code,
      `  const chain=['spine','chest','neck'];let length=0;
  for(const n of chain)length+=character.rest[n].distanceTo(character.rest[character.bones[n].parent.name]);
  for(const n of chain){const b=character.bones[n],share=character.rest[n].distanceTo(character.rest[b.parent.name])/length;
   character._kidXform(b.parent,this.p,this.parent);this.v.set(0,this.reachCorrection*share,0).applyQuaternion(this.parent.invert());b.position.add(this.v);
  }`,
      `  let entries=this._reachChain;
  if(!entries||this._reachChar!==character){
   this._reachChar=character;
   const chain=['spine','chest','neck'];let length=0;
   for(const n of chain)length+=character.rest[n].distanceTo(character.rest[character.bones[n].parent.name]);
   entries=this._reachChain=chain.map(n=>{const b=character.bones[n];return {b,parent:b.parent,share:character.rest[n].distanceTo(character.rest[b.parent.name])/length};});
  }
  for(let i=0;i<entries.length;i++){
   const {b,parent,share}=entries[i];
   this.parent.identity();for(let x=parent;x&&x!==character.kid;x=x.parent)this.parent.premultiply(x.quaternion);
   this.v.set(0,this.reachCorrection*share,0).applyQuaternion(this.parent.invert());b.position.add(this.v);
  }`,
      'cache reach chain shares and use quaternion-only parent walk in compensateReach');
  }

  if (rel === 'src/game/motion/source-controller.js') {
    code = replaceOnce(code,
      `  const walkClips=[this.directionClips(family,false,false),this.directionClips(family,true,false)];
  const runClips=[this.directionClips(family,false,true),this.directionClips(family,true,true)];`,
      `  let famTables=this._famTables?.get(family);
  if(!famTables||this._famTablesBank!==this.bank){
   if(!this._famTables||this._famTablesBank!==this.bank){this._famTables=new Map();this._famTablesBank=this.bank;}
   famTables={
    walk:[this.directionClips(family,false,false),this.directionClips(family,true,false)],
    run:[this.directionClips(family,false,true),this.directionClips(family,true,true)],
    jump0:this.choose([\`Jump_\${family}00\`,'Jump_Nrml00']),
    jump1:this.choose([\`JumpShoot_\${family}00\`,\`Jump_\${family}00\`,'Jump_Nrml00']),
    wait0:this.choose([\`WaitHold_\${family}\`,'WaitHold_Nrml','Wait']),
    wait1:this.choose([\`WaitShoot_\${family}\`,\`WaitHold_\${family}\`,'WaitHold_Nrml','Wait']),
    pivot0:this.choose([\`WaitHold_\${family}\`,'WaitHold_Nrml']),
    pivot1:this.choose([\`WaitShoot_\${family}\`,'WaitHold_Nrml']),
   };
   this._famTables.set(family,famTables);
  }
  const walkClips=famTables.walk,runClips=famTables.run;`,
      'cache per-family directional clip tables and resolved jump/wait/pivot clip names');
    code = replaceOnce(code,
      `  let stride=0;const list=[];
  for(let j=0;j<2;j++)for(let i=0;i<4;i++)for(let mode=0;mode<2;mode++){
   const weight=this.direction[i]*(j?run:1-run)*(mode?this.shootBlend:1-this.shootBlend);if(weight<1e-6)continue;
   const item=(j?runClips:walkClips)[mode][i],p=locomotionProfile(this.bank,item.name);
   // This is a convex blend of full authored stride lengths. The old code
   // projected each clip onto the blended heading a SECOND time; diagonals
   // consequently gained a much higher cadence than forward/side motion.
   const axis=p.axis;
   stride+=p.stride*weight*(Math.abs(axis[0])*this.retarget.lateralScale+Math.abs(axis[2])*this.retarget.scale);list.push({name:item.name,weight,profile:p});
  }`,
      `  let stride=0;
  const list=this._locoList||(this._locoList=[]);list.length=0;
  const locoPool=this._locoPool||(this._locoPool=[]);let locoIdx=0;
  for(let j=0;j<2;j++)for(let i=0;i<4;i++)for(let mode=0;mode<2;mode++){
   const weight=this.direction[i]*(j?run:1-run)*(mode?this.shootBlend:1-this.shootBlend);if(weight<1e-6)continue;
   const item=(j?runClips:walkClips)[mode][i],p=locomotionProfile(this.bank,item.name);
   // This is a convex blend of full authored stride lengths. The old code
   // projected each clip onto the blended heading a SECOND time; diagonals
   // consequently gained a much higher cadence than forward/side motion.
   const axis=p.axis;
   stride+=p.stride*weight*(Math.abs(axis[0])*this.retarget.lateralScale+Math.abs(axis[2])*this.retarget.scale);
   let entry=locoPool[locoIdx];if(!entry)entry=locoPool[locoIdx]={name:'',weight:0,profile:null};locoIdx++;
   entry.name=item.name;entry.weight=weight;entry.profile=p;list.push(entry);
  }`,
      'reuse locomotion blend list and item descriptors in SourceMotionController.advance');
    code = replaceOnce(code,
      '  const nominalCadence=list.reduce((sum,item)=>sum+item.weight*HOST_MOTION.fps/this.bank.clips.get(item.name).frames,0);',
      '  let nominalCadence=0;for(let i=0;i<list.length;i++){const item=list[i];nominalCadence+=item.weight*HOST_MOTION.fps/this.bank.clips.get(item.name).frames;}',
      'compute nominalCadence without closure allocation');
    code = replaceOnce(code,
      "  const jumpBase=this.choose([`Jump${shooting?'Shoot':''}_${family}00`,`Jump_${family}00`,`Jump_Nrml00`]);",
      "  const jumpBase=shooting?famTables.jump1:famTables.jump0;",
      'use cached jumpBase clip name');
    code = replaceOnce(code,
      "   const name=this.choose([`Wait${shooting?'Shoot':'Hold'}_${family}`,`WaitHold_${family}`,'WaitHold_Nrml','Wait']);",
      "   const name=shooting?famTables.wait1:famTables.wait0;",
      'use cached idle wait clip name');
    code = replaceOnce(code,
      "   const name=this.choose([`Wait${shooting?'Shoot':'Hold'}_${family}`,'WaitHold_Nrml']);",
      "   const name=shooting?famTables.pivot1:famTables.pivot0;",
      'use cached pivot clip name');
    code = replaceOnce(code,
      ` applyBody(dt,s){
  if(!this.active||!this.pose)return;
  if(!this.activationPose)this.activationPose=this.character.boneList.map(b=>({p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.clone()}));`,
      ` _syncRenderedPose(){
  if(!this._renderedPoseFromBones)return;
  this._renderedPoseFromBones=false;
  for(let i=0;i<this.character.boneList.length;i++){const b=this.character.boneList[i],saved=this.renderedPose[i];saved.p.copy(b.position);saved.q.copy(b.quaternion);saved.s.copy(b.scale);}
 }
 applyBody(dt,s){
  if(!this.active||!this.pose)return;
  if(this._renderedPoseFromBones&&this.state==='air'&&!this.manual&&this.finalState!=='air')this._syncRenderedPose();
  if(!this.activationPose)this.activationPose=this.character.boneList.map(b=>({p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.clone()}));`,
      'sync renderedPose lazily before retarget overwrites bones');
    code = replaceOnce(code,
      ` applyAccessories(dt){if(this.active&&this.pose){this.retarget.applyAccessories(this.pose,{hairTargets:!this.manual?this.hairTargets:null,shootBlend:this.shootBlend,dt});if(!this.manual)this.rootHair.update(dt,this.turnRate);for(let i=0;i<this.character.boneList.length;i++){const b=this.character.boneList[i],saved=this.renderedPose[i];saved.p.copy(b.position);saved.q.copy(b.quaternion);saved.s.copy(b.scale);}this.finalState=this.state;}}`,
      ` applyAccessories(dt){if(this.active&&this.pose){this.retarget.applyAccessories(this.pose,{hairTargets:!this.manual?this.hairTargets:null,shootBlend:this.shootBlend,dt});if(!this.manual)this.rootHair.update(dt,this.turnRate);this._renderedPoseFromBones=true;this.finalState=this.state;}}`,
      'defer renderedPose bone copies until air transition');
    code = replaceOnce(code,
      '    this.bank.sample(clip,frame,this.tmp,true);this.bodyBalance.add(p,item.weight);this.hairTargets.add(this.tmp,p,item.weight);',
      '    this.bank.sample(clip,frame,this.tmp,true);this.bodyBalance.add(p,item.weight);if(!c._oobBudget)this.hairTargets.add(this.tmp,p,item.weight);',
      'skip offscreen hairTargets accumulation during locomotion blend');
    code = replaceOnce(code,
      '  if(transition<1)this.hairTargets.mix(this.previousHairTargets,1-transition);',
      '  if(transition<1&&!c._oobBudget)this.hairTargets.mix(this.previousHairTargets,1-transition);',
      'skip offscreen hairTargets transition mix');
    code = replaceOnce(code,
      'this.gaitTargets.add(this.tmp,item.weight,p,normalizedFrame);this.shortTargets.add({wp:p.centers,wq:this.tmp.wq},item.weight);',
      'this.gaitTargets.add(this.tmp,item.weight,p,normalizedFrame);if(stepAmplitude<1){const st=this._shortPoseArg||(this._shortPoseArg={wp:null,wq:null});st.wp=p.centers;st.wq=this.tmp.wq;this.shortTargets.add(st,item.weight);}',
      'only accumulate shortTargets when stepAmplitude < 1 and reuse descriptor');
    code = replaceOnce(code,
      '   c._kidXform(c.bones.handR.parent,this.gripV,this.parentQ);',
      '   this.retarget._kidQuat(c.bones.handR.parent,this.parentQ);',
      'use quaternion-only walk for single-hand weapon wrist alignment');
  }

  if (rel === 'src/core/shadowcache.js') {
    code = replaceOnce(code,
      'if (!self.enabled || scene !== G.scene || !lights.length || (sm.autoUpdate === false && sm.needsUpdate === false))',
      'if (!self.enabled || sm.enabled === false || scene !== G.scene || !lights.length || (sm.autoUpdate === false && sm.needsUpdate === false))',
      'bypass cached shadows when the renderer shadow pass is disabled');
    code = replaceOnce(code,
      '      if (o.isSkinnedMesh || o.customDepthMaterial || o.morphTargetInfluences) { this.dynamic.add(o); return; }',
      '      if (o.isSkinnedMesh || o.customDepthMaterial || o.morphTargetInfluences || o.name?.startsWith(\'props:spin:\') || o.name?.startsWith(\'Moored_\')) { this.dynamic.add(o); return; }',
      'classify spinning prop instanced meshes and moored boats as dynamic shadow casters on first collect');
    code = replaceOnce(code,
      `    try {
      if (this.dirty || !sh.map || !this.cache) {`,
      `    let rebuilt = false;
    try {
      if (this.dirty || !sh.map || !this.cache) {`,
      'track rebuild frame in ShadowCache._render');
    code = replaceOnce(code,
      `        if (!ok) { this.enabled = false; sm.needsUpdate = true; return orig.call(sm, lights, scene, camera); }
        sm.needsUpdate = true;
      }
      // 2) restore static depth instead of clearing, then draw only what moves
      for (const s of this.static) s.o.castShadow = false;
      const r = this.renderer, clear = r.clear;
      const w = sh.map.width, hh = sh.map.height;
      r.clear = () => { this._blitDepth(this.cache, sh.map, w, hh); this._rebindTo(sh.map); };
      try { orig.call(sm, lights, scene, camera); }
      finally { r.clear = clear; for (const s of this.static) s.o.castShadow = true; }`,
      `        if (!ok) { this.enabled = false; sm.needsUpdate = true; return orig.call(sm, lights, scene, camera); }
        sm.needsUpdate = true;
        rebuilt = true;
        this._hasDynInMap = false;
      }
      // 2) restore static depth instead of clearing, then draw only what moves
      const stat = this._statSet || (this._statSet = new Set());
      if (this._statSetSrc !== this.static || this._statSetLen !== this.static.length) {
        stat.clear();
        for (let i = 0; i < this.static.length; i++) stat.add(this.static[i].o);
        this._statSetSrc = this.static; this._statSetLen = this.static.length;
      }
      let hasDynamic = false;
      const stack = this._dynStack || (this._dynStack = []);
      stack.length = 0;
      if (scene && Array.isArray(scene.children)) {
        if (scene.visible !== false) {
          stack.push(scene);
          while (stack.length) {
            const o = stack.pop();
            if (o.castShadow && (o.isMesh || o.isInstancedMesh) && !stat.has(o)) { hasDynamic = true; break; }
            const ch = o.children;
            if (ch && ch.length) {
              for (let ci = ch.length - 1; ci >= 0; ci--) {
                const child = ch[ci];
                if (child && child.visible !== false) stack.push(child);
              }
            }
          }
          stack.length = 0;
        }
      } else if (scene) {
        const checkDyn = (o) => {
          if (!hasDynamic && o.castShadow && (o.isMesh || o.isInstancedMesh) && !stat.has(o) && o.visible !== false) hasDynamic = true;
        };
        if (typeof scene.traverseVisible === 'function') scene.traverseVisible(checkDyn);
        else scene.traverse?.(checkDyn);
      }
      const w = sh.map.width, hh = sh.map.height;
      if (!hasDynamic) {
        if (!rebuilt && this._hasDynInMap) {
          this._blitDepth(this.cache, sh.map, w, hh);
          this._rebind();
          this._hasDynInMap = false;
        }
        return;
      }
      for (const s of this.static) s.o.castShadow = false;
      const r = this.renderer, clear = r.clear;
      r.clear = rebuilt
        ? () => { if (!this._rebindTo(sh.map)) clear.call(r, true, true, false); }
        : () => { if (!this._blitDepth(this.cache, sh.map, w, hh) || !this._rebindTo(sh.map)) clear.call(r, true, true, false); };
      try { orig.call(sm, lights, scene, camera); this._hasDynInMap = true; }
      finally { r.clear = clear; for (const s of this.static) s.o.castShadow = true; }`,
      'omit reverse blit on rebuild frame and skip blit when no visible dynamic casters');
    code = replaceOnce(code,
      '  _cullActors(camera) {\n    const out = [];',
      '  _cullActors(camera) {\n    const out = this._skippedOut || (this._skippedOut = []);\n    out.length = 0;',
      'reuse _cullActors skipped array');
    code = replaceOnce(code,
      '      if (!list.length || list._root !== root) { list.length = 0; list._root = root; root.traverse((o) => { if ((o.isMesh || o.isInstancedMesh) && o.castShadow) list.push(o); }); }',
      '      const _tier = a.character?.lod?.tier ?? -1;\n' +
      '      const _headChildren = a.character?.bones?.head?.children;\n' +
      '      const _headLen = _headChildren?.length ?? 0;\n' +
      '      const _headActive = _headChildren?.find?.((c) => !c.isBone && c.visible) || null;\n' +
      '      const _handWep = a.character?.bones?.handR?.children?.find?.((c) => !c.isBone) || null;\n' +
      '      if (!list.length || list._root !== root || list._lodTier !== _tier || list._headLen !== _headLen || list._headActive !== _headActive || list._handWep !== _handWep) { list.length = 0; list._root = root; list._lodTier = _tier; list._headLen = _headLen; list._headActive = _headActive; list._handWep = _handWep; root.traverse((o) => { if ((o.isMesh || o.isInstancedMesh) && o.castShadow) list.push(o); }); }',
      'invalidate actor shadow mesh cache on LOD, headgear, and weapon changes');
    code = replaceOnce(code,
      `  _blitDepth(fromRT, toRT, w, h) {
    const gl = this.renderer.getContext();
    const a = this._fbo(fromRT), b = this._fbo(toRT);
    if (!a || !b) return false;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, a);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, b);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    return true;
  }
  _rebind() {
    // hand the GL binding back to exactly what three.js believes is bound
    const gl = this.renderer.getContext();
    const cur = this.renderer.getRenderTarget();
    gl.bindFramebuffer(gl.FRAMEBUFFER, cur ? this._fbo(cur) || null : null);
  }`,
      `  _blitDepth(fromRT, toRT, w, h) {
    const gl = this.renderer.getContext();
    const a = this._fbo(fromRT), b = this._fbo(toRT);
    if (!a || !b) return false;
    const state = this.renderer.state;
    // Three tracks the scissor test. Asking WebGL instead stops the page in
    // Safari until its GPU process has worked through every earlier command.
    const tracked = !!(state?.disable && state.enable), target = tracked ? this.renderer.getRenderTarget() : null;
    const scissor = tracked ? !!(target ? target.scissorTest : this.renderer.getScissorTest?.()) : gl.isEnabled(gl.SCISSOR_TEST);
    if (tracked) state.disable(gl.SCISSOR_TEST);
    else if (scissor) gl.disable(gl.SCISSOR_TEST);
    try {
      if (state?.bindFramebuffer) {
        state.bindFramebuffer(gl.READ_FRAMEBUFFER, a);
        state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, b);
      } else {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, a);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, b);
      }
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      return true;
    } finally {
      if (scissor) (tracked ? state : gl).enable(gl.SCISSOR_TEST);
    }
  }
  _rebind() {
    // hand the GL binding back to exactly what three.js believes is bound
    const gl = this.renderer.getContext();
    const cur = this.renderer.getRenderTarget();
    const fbo = cur ? this._fbo(cur) || null : null;
    const state = this.renderer.state;
    if (state?.bindFramebuffer) {
      state.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
      state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbo);
      state.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  }`,
      'disable SCISSOR_TEST during depth blit and sync renderer framebuffer state in _rebind');
    code = replaceOnce(code,
      '  _rebindTo(rt) { const gl = this.renderer.getContext(); gl.bindFramebuffer(gl.FRAMEBUFFER, this._fbo(rt)); }',
      `  _rebindTo(rt) {
    const fbo = rt ? this._fbo(rt) : null;
    if (!fbo) return false;
    const gl = this.renderer.getContext();
    const state = this.renderer.state;
    if (state?.bindFramebuffer) {
      state.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
      state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbo);
      state.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    return true;
  }`,
      'guard null FBO and sync renderer framebuffer state in _rebindTo');
  }

  if (rel === 'src/world/paint.js') {
    if (code.includes('const orderState = ownerOrder && !cosmetic ? { accepted: false } : null;')) {
      code = replaceOnce(code,
        '    const orderState = ownerOrder && !cosmetic ? { accepted: false } : null;',
        '    const orderState = ownerOrder && !cosmetic ? ((this._orderState || (this._orderState = { accepted: false })), (this._orderState.accepted = false, this._orderState)) : null;',
        'reuse _orderState in PaintSystem.splat');
    }
  }

  return adaptVisualAudioQueue(rel, adaptOffscreenHairTargets(rel, code, replaceOnce));
}

// Return the expanded build input paths for audits, before hashing collapses keys.
export function qualityIdentityPaths() {
  return IDENTITY_FILES.slice();
}

export function qualityIdentity() {
  return Object.fromEntries(IDENTITY_FILES.map(file => [file,
    crypto.createHash('sha256').update(fs.readFileSync(new URL(file, import.meta.url))).digest('hex')]));
}
