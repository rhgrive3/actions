import { createHash } from 'node:crypto';
import { adaptBobTempleRim } from '../patches/local-quality/bob-temple-rim-adapter.mjs';
import { adaptBobUpperCuff } from '../patches/local-quality/bob-upper-cuff-adapter.mjs';
import { adaptKnotVentralSeat } from '../patches/local-quality/knot-ventral-seat-adapter.mjs';
import { adaptBlasterReticle } from '../patches/splatoon3/blaster-reticle-adapter.mjs';
import { adaptMatchRecordings } from '../patches/splatoon3/match-recordings-adapter.mjs';
import { adaptOwnerSfxRecordings } from '../patches/splatoon3/owner-sfx-recordings-adapter.mjs';
import { adaptChargerReticleSize } from '../patches/splatoon3/charger-reticle-size-adapter.mjs';
import { adaptCustomMatch } from '../patches/splatoon3/custom-match-adapter.mjs';
import { adaptSmallTeamModes } from '../patches/splatoon3/small-team-modes-adapter.mjs';
import { adaptCargoOfflineUnlock } from '../patches/splatoon3/cargo-offline-unlock-adapter.mjs';
import { adaptBotPaintPitch } from '../patches/splatoon3/bot-paint-pitch-adapter.mjs';
import { adaptBotTurfPaint, adaptBotFlankEmission } from '../patches/splatoon3/bot-turf-paint-adapter.mjs';
import { adaptBotWeakWeaponCombat } from '../patches/splatoon3/bot-weak-weapon-combat-adapter.mjs';
import { adaptBotCoverCombat } from '../patches/splatoon3/bot-cover-combat-adapter.mjs';
import { adaptBotSuperJumpSafety } from '../patches/splatoon3/bot-superjump-safety-adapter.mjs';
import { adaptTurfPoints } from '../patches/splatoon3/score-hud-adapter.mjs';
import { adaptDualiesStanceSpread } from '../patches/splatoon3/dualies-stance-spread-adapter.mjs';
import { adaptBotCombatQuality } from '../patches/splatoon3/bot-combat-quality-adapter.mjs';
import { adaptBotAimHumanize } from '../patches/splatoon3/bot-aim-humanize-adapter.mjs';
import { adaptDualiesSlideFx } from '../patches/splatoon3/dualies-slide-fx-adapter.mjs';
import { adaptWardrobe } from '../patches/splatoon3/wardrobe-adapter.mjs';
import { adaptBombBlastForecast } from '../patches/splatoon3/bomb-blast-forecast-adapter.mjs';
import { adaptPauseModalLifetime } from '../patches/local-quality/pause-modal-lifetime-adapter.mjs';
import { adaptOnlineAsyncEntry } from '../patches/local-quality/online-async-entry-adapter.mjs';
import { adaptLandscapePracticeWeapons } from '../patches/local-quality/landscape-practice-weapons-adapter.mjs';
import { adaptLandscapeGearNativeKeys } from '../patches/local-quality/landscape-gear-native-keys-adapter.mjs';
import { adaptLockerGearCatalog } from '../patches/local-quality/locker-gear-catalog-adapter.mjs';
import { adaptCharacterVisualStability } from '../patches/local-quality/character-visual-stability-adapter.mjs';
import { adaptFxShaderStability } from '../patches/local-quality/fx-shader-stability-adapter.mjs';
import { adaptMenuCardLayout } from '../patches/local-quality/menu-card-layout-adapter.mjs';
import { adaptQueueVisualWorld20261031 } from '../patches/local-quality/queue-visual-world-20261031-adapter.mjs';
import { adaptQueueUiAudio20261031 } from '../patches/local-quality/queue-ui-audio-20261031-adapter.mjs';
import { adaptViewportCache } from '../patches/local-quality/viewport-cache-adapter.mjs';
import { adaptReviewedHotpaths20261107 } from '../patches/local-quality/reviewed-hotpaths-20261107-adapter.mjs';
import { adaptInkCorePerf } from '../patches/local-quality/ink-core-perf-adapter.mjs';
import { adaptAuditFixes20261122 } from '../patches/local-quality/audit-fixes-20261122-adapter.mjs';
import { adaptNonWasmWaste } from '../patches/local-quality/nonwasm-waste-adapter.mjs';
import { adaptGpuWaste20261218 } from '../patches/local-quality/gpu-waste-20261218-adapter.mjs';
import { adaptCharClearcoatIbl } from '../patches/local-quality/char-clearcoat-ibl-adapter.mjs';
import { adaptRenderFirst } from '../patches/local-quality/render-first-adapter.mjs';
import { adaptEarlyFlush } from '../patches/local-quality/early-flush-adapter.mjs';
import { adaptFittedKidGeometry } from '../patches/local-quality/fitted-kid-geometry-adapter.mjs';
import { adaptInkShadingLite } from '../patches/local-quality/ink-shading-lite-adapter.mjs';
import { adaptShowcaseShaderWarm } from '../patches/local-quality/showcase-shader-warm-adapter.mjs';
import { adaptDesignRefresh } from '../patches/local-quality/design-refresh-adapter.mjs';
import { adaptMultiplayerDesign } from '../patches/local-quality/multiplayer-design-adapter.mjs';
import { adaptLockerEditorialPose } from '../patches/local-quality/locker-editorial-pose-adapter.mjs';
import { adaptShowcaseStance } from '../patches/local-quality/showcase-stance-adapter.mjs';
import { adaptUiFonts } from '../patches/local-quality/ui-fonts-adapter.mjs';
import { adaptJudgeStage } from '../patches/local-quality/judge-stage-adapter.mjs';
import { adaptMatchUi } from '../patches/local-quality/match-ui-adapter.mjs';
import { adaptWeaponIcons } from '../patches/local-quality/weapon-icons-adapter.mjs';
import { adaptSwimmerMenus } from '../patches/local-quality/squid-art.mjs';
import { adaptTouchMenuContextStability } from '../patches/local-quality/touch-menu-context-stability-adapter.mjs';
import { adaptTabletTouchResponsiveness } from '../patches/local-quality/tablet-touch-responsiveness-adapter.mjs';
import { adaptBrushRapidFireUi } from '../patches/local-quality/brush-rapid-fire-ui-adapter.mjs';
import { adaptHudLiveCost } from '../patches/local-quality/hud-live-cost-adapter.mjs';
import { adaptMapOpenStability } from '../patches/local-quality/map-open-stability-adapter.mjs';
import { adaptSparseMinimap } from '../patches/local-quality/minimap-sparse-adapter.mjs';
import { adaptQueueWeapons20261031 } from '../patches/local-quality/queue-weapons-20261031-adapter.mjs';
import { adaptTitleDemoBudget } from '../patches/local-quality/title-demo-budget-adapter.mjs';
import { adaptTitlePresentation } from '../patches/local-quality/title-presentation-adapter.mjs';
import { adaptUiFeedback20261104 } from '../patches/local-quality/ui-feedback-20261104-adapter.mjs';
import { adaptLandscapeWeaponDrawer } from '../patches/local-quality/landscape-weapon-drawer-adapter.mjs';
import { adaptLandscapeHome } from '../patches/local-quality/landscape-home-adapter.mjs';
import { adaptLandscapeWeapons } from '../patches/local-quality/landscape-weapons-adapter.mjs';
import { adaptLandscapeOnline } from '../patches/local-quality/landscape-online-adapter.mjs';
import { adaptLandscapeSettings } from '../patches/local-quality/landscape-settings-adapter.mjs';
import { adaptTurfIntroCamera, adaptBossTurfReveal } from '../patches/splatoon3/turf-intro-camera-adapter.mjs';
import { adaptQueueNetwork20261030 } from '../patches/network-replication/queue-network-20261030-adapter.mjs';
import { adaptQueueBots20261030 } from '../patches/local-quality/queue-bots-20261030-adapter.mjs';
import { adaptQueueUiAudio20261030 } from '../patches/local-quality/queue-ui-audio-20261030-adapter.mjs';
import { adaptQueueRender20261030 } from '../patches/local-quality/queue-render-20261030-adapter.mjs';
import { adaptBossStormVolume } from '../patches/splatoon3/boss-storm-volume-adapter.mjs';
import { adaptBossStormCover } from '../patches/splatoon3/boss-storm-cover-adapter.mjs';
import { adaptLockOptionRecovery } from '../patches/reliability/lock-option-recovery-adapter.mjs';
import { adaptDriveCoreQueue } from '../patches/local-quality/drive-core-queue-adapter.mjs';
import { adaptRemainingGameplay20261026 } from '../patches/local-quality/queue-remaining-gameplay-20261026-adapter.mjs';
import { adaptRemainingInkFlight20261026 } from '../patches/local-quality/queue-remaining-inkflight-20261026-adapter.mjs';
import { adaptQueueRemainingUiNetwork20261026 } from '../patches/local-quality/queue-remaining-ui-network-20261026-adapter.mjs';
import { adaptRemainingWorld20261026 } from '../patches/local-quality/queue-remaining-world-20261026-adapter.mjs';
import { adaptRemainingPaint20261026 } from '../patches/local-quality/queue-remaining-paint-20261026-adapter.mjs';
import { adaptHistoricalCharacter20261026 } from '../patches/local-quality/queue-historical-character-20261026-adapter.mjs';
import { adaptHistoricalSourceMotion20261026 } from '../patches/local-quality/queue-historical-source-motion-20261026-adapter.mjs';
import { adaptWeaponQueue20261024 } from '../patches/splatoon3/weapon-queue-20261024-adapter.mjs';
import { adaptDriveVisualAudio } from '../patches/local-quality/drive-visual-audio-adapter.mjs';
import { adaptQueueWorld20261024 } from '../patches/local-quality/queue-world-20261024-adapter.mjs';
import { adaptWorldQueueBuild } from '../patches/local-quality/world-queue-build-adapter.mjs';
import { adaptQueueExtraWorld } from '../patches/local-quality/queue-extra-world-adapter.mjs';
import { adaptQueueUi20261025 } from '../patches/local-quality/queue-ui-20261025-adapter.mjs';
import { adaptQueueExtraWeaponsFx } from '../patches/local-quality/queue-extra-weapons-fx-adapter.mjs';
import { adaptQueueExtraDecor } from '../patches/local-quality/queue-extra-decor-adapter.mjs';
import { adaptSettingsHudQueue } from '../patches/local-quality/settings-hud-queue-adapter.mjs';
import { adaptFiringCosmetics } from '../patches/splatoon3/firing-cosmetics-adapter.mjs';
import { adaptAddedUiMotion } from '../patches/local-quality/added-ui-motion-adapter.mjs';
import { adaptInputLensQueue } from '../patches/local-quality/input-lens-queue-adapter.mjs';
import { adaptCharacterShadowBatch } from '../patches/local-quality/character-shadow-batch-adapter.mjs';
import { adaptQueueNetworkUi } from '../patches/reliability/queue-network-ui-adapter.mjs';
import { adaptInkRipplePresentation } from '../patches/local-quality/ink-ripple-presentation-adapter.mjs';
import { adaptShowcaseIdlePools } from '../patches/local-quality/showcase-idle-pools-adapter.mjs';
import { adaptQueueNine } from '../patches/reliability/queue-nine-final-adapter.mjs';
import { adaptCombatProvenance } from '../patches/network-replication/combat-provenance-adapter.mjs';
import { adaptWeaponOpponentPreview } from '../patches/splatoon3/weapon-opponent-preview-adapter.mjs';
import { adaptWeaponOpponentPalette } from '../patches/splatoon3/weapon-opponent-palette-adapter.mjs';
import { adaptUiLocalization } from '../patches/splatoon3/ui-localization-adapter.mjs';
import { adaptNativeStages } from '../patches/native-stages/adapter.mjs';
import { adaptWeaponAudio } from '../patches/splatoon3/audio-adapter.mjs';
import { adaptLosslessShooterHud } from '../patches/local-quality/shooter-hud-hotpath-adapter.mjs';
import { adaptSource } from '../patches/splatoon3/adapter.mjs';
import { adaptTouchLayout } from '../patches/touch-layout/adapter.mjs';
import { adaptReliability } from '../patches/reliability/adapter.mjs';
import { adaptQualitySource, replaceOnce } from '../patches/local-quality/adapter.mjs';
import { adaptCombatGpuCpuPerfect, adaptCombatWave345 } from '../patches/local-quality/combat-gpu-cpu-perfect-adapter.mjs';
import { adaptPaintRenderRegions } from '../patches/local-quality/paint-render-regions-adapter.mjs';
import { adaptRenderTransfers } from '../patches/local-quality/render-transfer-optimization-adapter.mjs';
import { adaptProfilePortraitDetach, adaptStaticMenuArt } from '../patches/local-quality/static-menu-adapter.mjs';
import { adaptNetworkSource } from '../patches/network-replication/adapter.mjs';
import { adaptRange } from '../patches/practice-range/adapter.mjs';
import { adaptRanked } from '../patches/splatoon3/ranked-adapter.mjs';
import { adaptCameraAimControls } from '../patches/splatoon3/camera-aim-controls-adapter.mjs';
import { adaptProjectileVisuals } from '../patches/splatoon3/projectile-visual-adapter.mjs';
import { adaptMainInkFootprints } from '../patches/splatoon3/main-ink-footprint-adapter.mjs';
import { adaptLoadingScreen } from '../patches/local-quality/loading-screen-adapter.mjs';
import { adaptSpawnExclusion } from '../patches/splatoon3/spawn-exclusion-adapter.mjs';
import { adaptRemainingVisualQueue20261027 } from '../patches/local-quality/queue-remaining-visual-20261027-adapter.mjs';
import { adaptQueueNetwork20261027 } from '../patches/network-replication/queue-network-20261027-adapter.mjs';
import { adaptQueueAudioBuild20261027 } from '../patches/local-quality/queue-audio-build-20261027-adapter.mjs';
import { adaptCombatWorldQueue20261027 } from '../patches/local-quality/queue-combat-world-20261027-adapter.mjs';
import { adaptStringerChargeHud } from '../patches/splatoon3/stringer-charge-hud-adapter.mjs';
import { adaptQueueUiInput20261029 } from '../patches/local-quality/queue-ui-input-20261029-adapter.mjs';
import { adaptQueueUiContinuation20261029 } from '../patches/local-quality/queue-ui-continuation-20261029-adapter.mjs';
import { adaptQueueVisualContinuation20261029 } from '../patches/local-quality/queue-visual-continuation-20261029-adapter.mjs';
import { adaptWorldNative20261029 } from '../patches/local-quality/queue-world-native-20261029-adapter.mjs';
import { adaptQueueCombatNetwork20261029 } from '../patches/local-quality/queue-combat-network-20261029-adapter.mjs';
import { adaptQueueAudio20261029 } from '../patches/local-quality/queue-audio-20261029-adapter.mjs';
import { adaptLateRoot20261029 } from '../patches/local-quality/queue-late-root-20261029-adapter.mjs';

// #1165: the Roller ink band must claim its seeded GPU core in the CPU turf
// grid. Apply at build time so the upstream game snapshot remains immutable.
// #1165: CPU/GPU already share the native triangular seeded band morphology
// from adaptIssueBatch1171. Do not change either signed-distance equation.
// Its old circular scan box, however, is smaller than the rotated rounded
// rectangle at some seed phases. Cover the *whole* existing GPU body in CPU.
function adaptRollerBandParity(rel, code) {
  if (rel !== 'src/world/paint.js') return code;
  const old = '    const ext = roll ? r * (Math.hypot(BAND_L, BAND_W) + BAND_R + 0.05) : r * (stencil ? Math.max(1, 1 + sa) : 1 + sa) * (kind >= 20 ? 1.74 : stencil ? 1.42 : sourced ? 1 : WOB_MAX);';
  const next = '    const ext = roll ? r * Math.hypot(BAND_L + BAND_R, BAND_W + BAND_R + 0.12) : r * (stencil ? Math.max(1, 1 + sa) : 1 + sa) * (kind >= 20 ? 1.74 : stencil ? 1.42 : sourced ? 1 : WOB_MAX);';
  // 0.12 is the exact 0.08+0.04 maximum of the emitted GPU tooth waves.
  // Rotations cannot escape the enclosing circle of the rounded half-axes.
  return replaceOnce(code, old, next, 'Roller rotated GPU core stays in CPU scan bounds');
}

// Preserve the source adapter's fail-closed check and label its boundary when
// paint rewrites drift. Leave all other modules' errors untouched.
function applyPaintStage(adapter, rel, code, ...args) {
  if (rel !== 'src/world/paint.js') return adapter(rel, code, ...args);
  try {
    return adapter(rel, code, ...args);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`Paint composition at ${adapter.name}: ${reason}`, { cause });
  }
}

// Earlier adaptQualitySource -> adaptPaintHotpath owns prepared _cpuSplat
// writes, personal credit and team counts. Extend that owner, not its old
// upstream text from a downstream pass. The sequence here owns the later
// growth, region query/render, and native-contact connections in existing order.
// Historical projections and intervening non-paint calls keep their position.
function composeWorldAndPaintSequence(rel, code) {
  code = adaptRemainingWorld20261026(rel, code);
  code = applyPaintStage(adaptRemainingPaint20261026, rel, code);
  code = adaptHistoricalSourceMotion20261026(rel, code);
  code = adaptHistoricalCharacter20261026(rel, code);
  code = adaptRemainingVisualQueue20261027(rel, code);
  code = adaptQueueAudioBuild20261027(rel, code);
  code = applyPaintStage(adaptCombatWorldQueue20261027, rel, code);
  code = adaptQueueNetwork20261027(rel, code, replaceOnce);
  code = applyPaintStage(adaptCombatGpuCpuPerfect, rel, code, replaceOnce);
  code = adaptRenderTransfers(rel, code, replaceOnce);
  code = adaptQueueUiInput20261029(rel, code);
  code = applyPaintStage(adaptWorldNative20261029, rel, code);
  code = adaptQueueCombatNetwork20261029(rel, code);
  code = adaptQueueAudio20261029(rel, code);
  code = applyPaintStage(adaptPaintRenderRegions, rel, code, replaceOnce);
  return adaptLockOptionRecovery(rel, code);
}

// Keep the tested source path identical to the production build's adapters.
// Late and build-only: preserve world/quality/native/Worker call-site anchors
// until all game adapters have run. Keep the existing await and catch/return
// behavior; these envelopes are elapsed readiness, never main CPU occupancy.
function adaptGameReadinessProfile(rel, code) {
  if (rel !== 'src/main.js') return code;
  function wrap(call, kind, n) {
    const original='await '+call+';';
    if (code.split(original).length!==n+1) throw new Error('Game readiness diagnostics anchor changed: '+kind);
    code=code.replaceAll(original, () => `{
      const readinessSpan=this._iwGameCpu?.beginAsync('${kind}');
      let returned=false;
      try { ${original} returned=true; }
      finally { readinessSpan?.finish(returned); }
    }`);
  }
  wrap('this._buildWorld(map, flow, mapTheme(map, opts.time))','game.readiness.world',1);
  wrap('this._buildWorld(map, flow, mapTheme(map, cfg.time))','game.readiness.world',1);
  wrap('this._warmCharacters(m, flow)','game.readiness.characters',2);
  return code;
}

export function adaptBuildSource(rel, code, options = {}) {
  // The sealed text-only character test projects the pre-Bob/Knot raw shape.
  // It predates those owners, so their anchors do not exist in this input.
  // The normal publisher does not request this historical projection.
  const frozenShape = options.reviewedPreBobKnotGeo === true;
  if (frozenShape && (rel !== 'src/game/character-geo.js' ||
      createHash('sha256').update(code).digest('hex') !== '1e8b8874385b3a429ceb10e043c0234f60615a7de0c08cfcab4a58d460994179')) {
    throw new Error('Historical character projection requires the exact reviewed raw shape');
  }
  // Source lives under inkwave-public/, whereas compiled modules share the
  // versioned site's root with patches/. Keep direct Node imports working and
  // remap exactly this import in published output.
  if (rel === 'src/world/prop-packs.js') code = replaceOnce(code,
    "'../../../patches/practice-range/stage/props.mjs'",
    "'../../patches/practice-range/stage/props.mjs'",
    'selected prop packs source/site relocation');
  if (rel === 'src/game/inkCollision.js') code = replaceOnce(code,
    "from '../../../patches/native-stages/runtime/native-projectile-sweep.mjs'",
    "from '../../patches/native-stages/runtime/native-projectile-sweep.mjs'",
    'native sweep source/site relocation');
  code = adaptBotFlankEmission(rel, code, replaceOnce);
  code = adaptSource(rel, code);
  code = adaptTouchLayout(rel, code);
  code = adaptReliability(rel, code);
  code = adaptQualitySource(rel, code);
  code = adaptSettingsHudQueue(rel, code, replaceOnce);
  code = adaptNetworkSource(rel, code);
  code = adaptRange(rel, code);
  code = adaptRanked(rel, code);
  code = adaptNativeStages(rel, code);
  code = adaptWorldQueueBuild(rel, code, replaceOnce);
  code = adaptShowcaseIdlePools(rel, code, replaceOnce);
  code = adaptInkRipplePresentation(rel, code, replaceOnce);
  // Audio patches are applied before the verified final camera pass.
  // The camera adapter must retain the terminal fail-closed position.
  code = adaptWeaponAudio(rel, code);
  code = adaptProjectileVisuals(rel, code);
  code = adaptUiLocalization(rel, code);
  code = adaptMainInkFootprints(rel, code);
  code = adaptRollerBandParity(rel, code);
  code = adaptWeaponOpponentPalette(rel, code);
  code = adaptWeaponOpponentPreview(rel, code);
  code = adaptInputLensQueue(rel, code);
  code = adaptSpawnExclusion(rel, code);
  const composed = adaptAddedUiMotion(rel, adaptCharacterShadowBatch(rel, adaptQueueNetworkUi(rel, adaptCombatProvenance(rel, applyZevantDisplayName(rel, adaptLoadingScreen(rel, adaptQueueNine(rel, adaptStaticMenuArt(rel, adaptCameraAimControls(rel, code), replaceOnce)))))), replaceOnce));
  code = adaptFiringCosmetics(rel, composed);
  code = adaptDriveCoreQueue(rel, code, replaceOnce);
  code = adaptWeaponQueue20261024(rel, code, replaceOnce);
  code = adaptDriveVisualAudio(rel, code, replaceOnce);
  code = adaptQueueWorld20261024(rel, code, replaceOnce);
  code = adaptQueueExtraWorld(rel, code);
  code = adaptQueueExtraWeaponsFx(rel, code);
  code = adaptQueueUi20261025(rel, code);
  code = adaptStringerChargeHud(rel, code);
  code = adaptLosslessShooterHud(rel, adaptQueueExtraDecor(rel, code), replaceOnce);
  code = adaptRemainingGameplay20261026(rel, code);
  code = adaptRemainingInkFlight20261026(rel, code);
  code = adaptQueueRemainingUiNetwork20261026(rel, code);
  code = composeWorldAndPaintSequence(rel, code);
  code = adaptQueueUiContinuation20261029(rel, code);
  code = adaptQueueVisualContinuation20261029(rel, code);
  code = adaptLateRoot20261029(rel, code);
  code = adaptQueueBots20261030(rel, code);
  code = adaptTurfIntroCamera(rel, adaptCombatWave345(rel, code, replaceOnce, options));
  code = adaptQueueNetwork20261030(rel, code);
  code = adaptQueueUiAudio20261030(rel, code);
  code = adaptQueueRender20261030(rel, code);
  code = adaptBossStormVolume(rel, code);
  code = adaptBossStormCover(rel, code);
  code = adaptLandscapeHome(rel, code);
  code = adaptLandscapeWeapons(rel, code);
  code = adaptLandscapeOnline(rel, code);
  code = adaptLandscapeSettings(rel, code);
  code = adaptLandscapeWeaponDrawer(rel, code);
  code = adaptPauseModalLifetime(rel, code);
  code = adaptOnlineAsyncEntry(rel, code);
  code = adaptLandscapePracticeWeapons(rel, code);
  code = adaptLandscapeGearNativeKeys(rel, code);
  // In-process A/B harnesses can isolate this final material pass. The site
  // builder always uses the default enabled path; no runtime toggle is exposed.
  if (options.characterVisualStability !== false) code = adaptCharacterVisualStability(rel, code);
  code = adaptFxShaderStability(rel, code);
  code = adaptMenuCardLayout(rel, code, replaceOnce);
  if (options.queueVisualWorld20261031 !== false) code = adaptQueueVisualWorld20261031(rel, code);
  if (options.queueUiAudio20261031 !== false) code = adaptQueueUiAudio20261031(rel, code);
  if (options.queueWeapons20261031 !== false) code = adaptQueueWeapons20261031(rel, code);
  // The title owns its decorative demo budget and presentation after all
  // shared menu/gameplay passes, without changing playable match settings.
  code = adaptTitleDemoBudget(rel, code);
  code = adaptTitlePresentation(rel, code, replaceOnce);
  code = adaptBlasterReticle(rel, code, replaceOnce);
  // Owner-supplied match music/cues; anchors are the final composed text.
  code = adaptMatchRecordings(rel, code, replaceOnce);
  // Owner feedback (menus, icons, result music hand-off, clam chime) after
  // every other menu/UI pass; anchors are the final composed text.
  code = adaptUiFeedback20261104(rel, code, replaceOnce);
  // Owner-recorded original SFX replace synthesized cues by name (final text).
  code = adaptOwnerSfxRecordings(rel, code, replaceOnce);
  // Charger-family charge circle at 60% radius (final HUD text and CSS).
  code = adaptChargerReticleSize(rel, code, replaceOnce);
  // Offline custom match rules, detailed results (installed from main.js).
  code = adaptCustomMatch(rel, code, replaceOnce);
  // Inkbox Depot and the lobby's 2v2 / 1v1 Turf War (final composed text).
  code = adaptSmallTeamModes(rel, code, replaceOnce);
  // Bot combat quality (final bots.js text).
  code = adaptBotCombatQuality(rel, code, replaceOnce);
  // Shooter / Dualies Bots paint with a shallower aim (owner request).
  code = adaptBotPaintPitch(rel, code, replaceOnce);
  code = adaptBotTurfPaint(rel, code, replaceOnce);
  code = adaptBotWeakWeaponCombat(rel, code, replaceOnce);
  code = adaptBotCoverCombat(rel, code, replaceOnce);
  code = adaptBotSuperJumpSafety(rel, code, replaceOnce);
  code = adaptTurfPoints(rel, code);
  // Keep the two guide rays independent of the displayed pistol stance.
  // Frozen pre-request evidence (native action corpus, historical Character
  // owner) may compose without this pass and replay it explicitly.
  if (options.dualiesStanceSpread !== false) code = adaptDualiesStanceSpread(rel, code, replaceOnce);
  code = adaptDualiesSlideFx(rel, code, replaceOnce);
  // Outfit silhouettes and shoe constructions (shared mesh → one per outfit).
  // Frozen character evidence compares the shared cloth mesh and composes without it.
  if (options.wardrobe !== false) code = adaptWardrobe(rel, code, replaceOnce);
  // No bomb blast-radius forecast rings (owner request).
  code = adaptBombBlastForecast(rel, code, replaceOnce);
  // Every per-frame window.innerWidth/innerHeight read answers from one cached pair.
  code = adaptViewportCache(rel, code);
  if (options.reviewedHotpaths20261107 !== false) code = applyPaintStage(adaptReviewedHotpaths20261107, rel, code, replaceOnce);
  if (options.auditFixes20261122 !== false) code = applyPaintStage(adaptAuditFixes20261122, rel, code, replaceOnce);
  code = adaptBossTurfReveal(rel, code);
  if (options.nonWasmWaste !== false) code = adaptNonWasmWaste(rel, code, replaceOnce);
  if (options.touchMenuContextStability !== false) code = adaptTouchMenuContextStability(rel, code, replaceOnce);
  if (options.tabletTouchResponsiveness !== false) code = adaptTabletTouchResponsiveness(rel, code, replaceOnce);
  if (options.brushRapidFireUi !== false) code = adaptBrushRapidFireUi(rel, code, replaceOnce);
  if (options.mapOpenStability !== false) code = adaptMapOpenStability(rel, code, replaceOnce);
  if (options.inkCorePerf !== false) code = applyPaintStage(adaptInkCorePerf, rel, code, replaceOnce);
  if (options.gpuWaste20261218 !== false) code = adaptGpuWaste20261218(rel, code, replaceOnce);
  if (options.charClearcoatIbl !== false) code = adaptCharClearcoatIbl(rel, code, replaceOnce);
  code = adaptFittedKidGeometry(rel, code, replaceOnce);
  if (options.cargoOfflineUnlock !== false) code = adaptCargoOfflineUnlock(rel, code, replaceOnce);
  code = adaptBobTempleRim(rel, code, replaceOnce);
  if (!frozenShape) {
    code = adaptBobUpperCuff(rel, code, replaceOnce);
    code = adaptKnotVentralSeat(rel, code, replaceOnce);
  }
  // Normal-difficulty Bot aim humanizing (owner report 2026-12-18), last: anchors are final text.
  code = adaptBotAimHumanize(rel, code, replaceOnce);
  // Render-first frame pipelining: anchors are the final main.js text.
  if (options.renderFirst !== false) code = adaptRenderFirst(rel, code, replaceOnce);
  // Early GPU submission experiment (opt-in): anchors are the final main.js text.
  if (options.earlyFlush !== false) code = adaptEarlyFlush(rel, code, replaceOnce);
  if (options.inkShadingLite !== false) code = adaptInkShadingLite(rel, code, replaceOnce);
  if (options.showcaseShaderWarm !== false) code = adaptShowcaseShaderWarm(rel, code, replaceOnce);
  code = adaptLockerGearCatalog(rel, code);
  // Menu stages: authored two-footed stances instead of the in-match weapon wait.
  if (options.lockerEditorialPose !== false) code = adaptLockerEditorialPose(rel, code);
  if (options.showcaseStance !== false) code = adaptShowcaseStance(rel, code, replaceOnce);
  // Menu design refresh: CSS layer last in the cascade; weapon screen hooks on the final menus.js text.
  if (options.designRefresh !== false) code = adaptDesignRefresh(rel, code, replaceOnce);
  // Online hub and lobby: after the menu layer it builds on.
  if (options.designRefresh !== false && options.multiplayerDesign !== false) code = adaptMultiplayerDesign(rel, code, replaceOnce);
  code = adaptProfilePortraitDetach(rel, code, replaceOnce);
  // The judgement scene is its own stage, so the paint owner chain can be replayed up to it.
  if (options.matchUi !== false && options.judgeStage !== false) code = adaptJudgeStage(rel, code, replaceOnce);
  if (options.matchUi !== false) code = adaptMatchUi(rel, code, replaceOnce);
  // UI fonts: after every CSS layer, so all font stacks are covered.
  if (options.weaponIcons !== false) code = rel === 'src/ui/menus.js' ? adaptSwimmerMenus(code) : adaptWeaponIcons(rel, code);
  if (options.uiFonts !== false) code = adaptUiFonts(rel, code, replaceOnce);
  if (options.sparseMinimap !== false) code = adaptSparseMinimap(rel, code, replaceOnce);
  // After every HUD pass: anchors are the final text.
  if (options.nonWasmWaste !== false && options.brushRapidFireUi !== false) code = adaptHudLiveCost(rel, code, replaceOnce);
  return adaptGameReadinessProfile(rel, code);
}

// Display-only rename applied after all gameplay/UI adapters. Keep the upstream
// input snapshot, storage keys, JS identifiers and source hash lock unchanged.
const ZEVANT_DISPLAY_REPLACEMENTS = {
  'index.html': [
    ['<title>INKWAVE — ナワバリバトル</title>', '<title>ZEVANT — ナワバリバトル</title>'],
    ['content="INKWAVE：4対4', 'content="ZEVANT：4対4'],
  ],
  'src/ui/hud.js': [
    ["        h('small', null, isJa ? 'をたおした!' : tu('SPLATTED')),",
     "        null,"],
  ],
  'styles/hud.css': [
    ['.iw-ret--charger .iw-ret__dot, .iw-ret--splatling .iw-ret__dot { width:',
     '.iw-ret--shooter .iw-ret__dot { display: none; }\n.iw-ret--charger .iw-ret__dot, .iw-ret--splatling .iw-ret__dot { width:'],
  ],
  'src/config.js': [
    ["export const GAME_TITLE = 'INKWAVE';", "export const GAME_TITLE = 'ZEVANT';"],
  ],
  'src/ui/menus.js': [
    ['The INKWAVE servers didn', 'The ZEVANT servers didn'],
    ['The squidkids and code behind INKWAVE', 'The squidkids and code behind ZEVANT'],
  ],
  'src/i18n.js': [
    ["'The squidkids and code behind INKWAVE': 'INKWAVE をつくった仲間たち'", "'The squidkids and code behind ZEVANT': 'ZEVANT をつくった仲間たち'"],
  ],
};

export function applyZevantDisplayName(rel, code) {
  for (const [before, after] of ZEVANT_DISPLAY_REPLACEMENTS[rel] || []) {
    code = replaceOnce(code, before, after, 'ZEVANT public display name (' + rel + ')');
  }
  if (rel === 'index.html') {
    const inlineFavicon = /<link rel="icon" href="data:image\/svg\+xml,[^"]*">/;
    if (!inlineFavicon.test(code)) throw new Error('ZEVANT PWA: expected the original inline favicon exactly once');
    code = code.replace(inlineFavicon,
      '<link rel="icon" type="image/png" sizes="32x32" href="patches/splatoon3/pwa/favicon-32.png">');
  }
  return code;
}
