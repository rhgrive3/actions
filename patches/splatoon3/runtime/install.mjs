import { installSelfOcclusion } from './self-occlusion.mjs';
import { MAIN_WEAPON_CATALOG } from './main-weapon-catalog-data.mjs';
import { installNativeSprinklerDamage } from './native-sprinkler-damage.mjs';
import { installTurfCombatGate } from './turf-combat.mjs';
import { installObjectDamageCause } from './sub-resistance.mjs';
import { installSplatGhostReturn } from '../issue-284-adapter.mjs';
import { installIssue196SpecialChargeCancel } from '../issue-196-adapter.mjs';
import * as THREE from 'three';
import { G, on, emit } from '../../../src/core/ctx.js';
import { PLAYER, WEAPONS, WEAPON_ORDER, SUB, SPECIALS, DEFAULT_SETTINGS } from '../../../src/config.js';
import { Actor } from '../../../src/game/actor.js';
import { CameraRig } from '../../../src/game/cameraRig.js';
import { Character, CHARACTER_CHANNELS, CHARACTER_TIMERS, CHARACTER_FOOT_MODES, CHARACTER_FOOT_METRICS, CHARACTER_BOMB_POSE } from '../../../src/game/character.js';
import { WeaponRunner, Projectiles } from '../../../src/game/weapons.js';
import { FX } from '../../../src/fx/fx.js';
import { NetMatch } from '../../../src/net/netmatch.js';
import { LANG, TXT } from '../../../src/i18n.js';
import { PaintSystem } from '../../../src/world/paint.js';
import { Minimap } from '../../../src/game/minimap.js';
import { PlayerController } from '../../../src/game/player.js';
import { Input } from '../../../src/core/input.js';
import { Physics, Hit } from '../../../src/game/physics.js';
import { Menus } from '../../../src/ui/menus.js';
import { HUD } from '../../../src/ui/hud.js';
import { SUB_ICONS, SPECIAL_ICONS } from '../../../src/ui/ui-icons.js';
import { ShadowCache } from '../../../src/core/shadowcache.js';
import { installMovement } from './movement.mjs';
import { installNormalJumpHold } from './normal-jump-hold.mjs';
import { installMovementMotion } from './movement-motion.mjs';
import { installSquidrollEffects } from './squidroll-effects.mjs';
import { installMinimapDirty } from './minimap-dirty.mjs';
import { installWeapons, installArcPreviewPerformance } from './weapons.mjs';
import { installWeaponsFidelity } from './weapons-fidelity.mjs';
import { registerMainWeaponCatalog, installMainWeaponCatalogRuntime } from './main-weapon-catalog.mjs';
import { registerAlternateWeaponKits } from './alternate-weapon-kits.mjs';
import { installMenuLayout } from './menu-layout.mjs';
import { installRollerBodyKnockback } from './roller-body-knockback.mjs';
import { installMuzzleFeedback } from './muzzle-feedback.mjs';
import { installShotGuide } from './weapons-fidelity.mjs';
import { installChargerSurface } from './charger-surface.mjs';
import { installSubSpecialFidelity } from './sub-special-fidelity.mjs';
import { installKitDefense } from './kit-defense.mjs';
import { installKitSubs } from './kit-subs.mjs';
import { installBombModels } from './bomb-models.mjs';
import { installKitBigBubbler } from './kit-big-bubbler.mjs';
import { installKitInkVac } from './kit-ink-vac.mjs';
import { installKitNetwork } from './kit-network.mjs';
import { installBotPaintDeviceProfile } from '../../local-quality/bot-paint-device-profile.mjs';
import { registerSupportKit, installSupportGameplay } from './kit-support.mjs';
import { installKitTrizooka } from './kit-trizooka.mjs';
import { composeKits, registerKitMetadata } from './kit-composition.mjs';
import { installCatalogueKitIcons } from './ui-kit-icons.mjs';
import { installGear, abilityPoints } from './gear.mjs';
import { createGearLayout } from './gear-layout.mjs';
import { bindGearInteraction } from './gear-interaction.mjs';
import { installHealthBarHud } from './health-bars.mjs';
import { installFlow } from './flow.mjs';
import { installResources } from './resources.mjs';
import { installClock } from './clock.mjs';
import { installScoring } from './scoring.mjs';
import { installUi } from './ui.mjs';
import { installRendering, installDeathCamera } from './render.mjs';
import { installRollerMotion } from './roller.mjs';
import { installWalkMotion } from './walk.mjs';
import { installWeaponMotion } from './weapon-motion.mjs';
import { installFlowMotion } from './flow-motion.mjs';
import { installBombMotion } from './bomb-motion.mjs';
import { installWeaponDetailMotion } from './weapon-detail-motion.mjs';
import { installWeaponFamilyMotion } from './weapon-family-motion.mjs';
import { installWeaponHandoffMotion } from './weapon-handoff-motion.mjs';
import { installJumpMotion } from './jump-motion.mjs';
import { installLandingMotion } from './landing-motion.mjs';
import { installSwimMotion } from './swim-motion.mjs';
import { installWallMotion } from './wall-motion.mjs';
import { installFormMotion } from './form-motion.mjs';
import { installDualiesMotion } from './dualies-motion.mjs';
import { installDualiesNetwork } from './dualies-network.mjs';
import { installBrellaNetwork } from './brella-network.mjs';
import { installRollerDetailMotion } from './roller-detail-motion.mjs';
import { installRollerFold } from './roller-fold.mjs';
import { installSuperjumpMotion } from './superjump-motion.mjs';
import { installSuperJumpTargetNotification } from './superjump-target-notification.mjs';
import { installSquidrollMotion } from './squidroll-motion.mjs';
import { installHitSpawnMotion } from './hit-spawn-motion.mjs';
import { installWeaponHitReaction } from './weapon-hit-reaction.mjs';
import { installSpawnPoseMotion } from './spawn-pose-motion.mjs';
import { installIdleMotion } from './idle-motion.mjs';
import { installBodyProportion } from './body-proportion.mjs';
import { installEmotesMotion } from './emotes-motion.mjs';
import { installSpecialMotion, installSpecialPresentation } from './special-motion.mjs';
import { installFaceMotion } from './face-motion.mjs';
import { installRespawnLifecycle } from './respawn-lifecycle.mjs';
import { installSquidSpawnPresentation } from './squid-spawn-presentation.mjs';
import { installCarryMotion } from './carry-motion.mjs';
import { installControllerMotion } from './controller-motion.mjs';
import { installTripleSlamFists } from './triple-slam-fists.mjs';
import { installDeathBlast } from './death-blast.mjs';
import { installAllSubs, replaySub } from './all-subs.mjs';
import { installAllSpecials, replaySpecial } from './all-specials.mjs';
import { installThrowPrediction } from './throw-prediction.mjs';
import { installSpecialModels } from './special-presentation.mjs';
import { installSpecialVfx, observeSpecialReplay } from './special-vfx.mjs';
import {installCatalogueSplashdown,replaySplashdown,installCatalogueLoadout,SUB_NAMES,SPECIAL_NAMES,installCatalogueNetwork,completeBaseKits,installCatalogueVision,installCatalogueBeakonJumps,installCatalogueControls} from './catalogue.mjs';

let installed = false;
export function install(profile) {
  if (installed) throw new Error('INKWAVE patches already installed');
  if (profile.schema !== 1 || profile.referenceVersion !== '11.3.0') throw new Error('Unsupported gameplay profile');
  const api = { THREE, G, on, emit, LANG, TXT, PLAYER, WEAPONS, WEAPON_ORDER, SUB, SPECIALS, SUB_ICONS, SPECIAL_ICONS, Actor, CameraRig, NetMatch, Character, CHARACTER_CHANNELS, CHARACTER_TIMERS, CHARACTER_FOOT_MODES, CHARACTER_FOOT_METRICS, CHARACTER_BOMB_POSE, WeaponRunner, Projectiles, FX, PaintSystem, Minimap, PlayerController, Menus, HUD, ShadowCache, Physics, Hit };
  Object.assign(PLAYER, profile.player);
  for (const [kind, data] of Object.entries(profile.weapons)) {
    if (!WEAPONS[kind]) throw new Error(`Missing upstream weapon ${kind}`);
    Object.assign(WEAPONS[kind], data);
  }
  Object.assign(SUB.bomb, profile.bomb);
  for (const [id, data] of Object.entries(profile.specials || {})) Object.assign(SPECIALS[id], data);
  // The optional legacy scope keeps its original kit, optics and paint owner.
  // Supply only the two required legacy-consumer endpoints from its pinned record.
  if (WEAPONS.charger_scope) {
    const scope = MAIN_WEAPON_CATALOG.records.find(r => r.sourceActor === 'WeaponChargerNormalScope');
    const inkMin = scope?.parameters?.WeaponParam?.InkConsumeMinCharge;
    const damagePartialMax = scope?.parameters?.DamageParam?.ValueMaxCharge;
    if (!Number.isFinite(inkMin) || !Number.isFinite(damagePartialMax)) throw new Error('Missing sourced scope endpoints');
    WEAPONS.charger_scope.scopedCharge = scope.parameters.WeaponScopeParam != null;
    WEAPONS.charger_scope.inkMin ??= inkMin * 100;
    WEAPONS.charger_scope.damagePartialMax ??= damagePartialMax / 10;
    // The legacy runner shares the normal Charger's recovery/payment owners.
    // In particular weapon-gates reads rechargeDelay after every release:
    // leaving it undefined makes cooldown NaN and permanently rejects shot 2.
    for (const key of ['rechargeDelay','postShotSwimTime','minimumChargeTime',
      'minReleaseTime','emptyChargeRate','airChargeRate','swimChargeStartDelay','inkRecoverStop'])
      WEAPONS.charger_scope[key] ??= profile.weapons.charger[key];
  }
  registerMainWeaponCatalog(api);
  installWeapons(api, profile);
  installSubSpecialFidelity(api, profile);
  installKitDefense(api);
  installKitSubs(api, profile);
  // Presentation only: Splat/Suction/Curling silhouettes, held and thrown.
  installBombModels(api);
  installKitBigBubbler(api, profile);
  installKitInkVac(api, profile);
  installKitTrizooka(api, profile);
  registerSupportKit(api);
  registerKitMetadata(api);
  composeKits(api);
  installKitNetwork(api);
  installRollerMotion(api, profile);
  installMovement(api, profile);
  installNormalJumpHold(api, profile);
  installMovementMotion(api, profile);
  installSquidrollEffects(api, profile);
  // Keep respawn-owned gameplay wrappers outside Squid Spawn: its Turf branch
  // starts a new life without invoking the legacy native respawn method.
  installRespawnLifecycle(api, profile);
  installSquidSpawnPresentation(api);
  installGear(api, profile);
  installFlow(api, profile);
  installResources(api, profile);
  // Pinned SplPlayer DieBlastParam: only the death-burst paint call changes.
  installDeathBlast(api, profile);
  installScoring(api);
  installClock(api);
  installUi(api);
  installHealthBarHud(api);
  installRendering(api);
  installWeaponMotion(api, profile);
  installBombMotion(api);
  installDualiesMotion(api, profile);
  installCarryMotion(api);
  installWalkMotion(api, profile);
  installJumpMotion(api, profile);
  installLandingMotion(api, profile);
  installSwimMotion(api, profile);
  installWallMotion(api, profile);
  installFormMotion(api, profile);
  installRollerDetailMotion(api, profile);
  // Presentation only: the Roller's articulated middle hinge reads the attack state
  // installRollerMotion/roller logic already own and never writes gameplay back.
  installRollerFold(api, profile);
  installSuperjumpMotion(api, profile);
  installSquidrollMotion(api, profile);
  installHitSpawnMotion(api, profile);
  installSpawnPoseMotion(api);
  installDeathCamera(api);
  installIdleMotion(api, profile);
  installBodyProportion(api);
  installEmotesMotion(api, profile);
  installSpecialMotion(api, profile);
  installFlowMotion(api);
  installFaceMotion(api, profile);
  installControllerMotion({ Input, PlayerController, G });
  // Issue #798: the arc guide is presentation-only. Throttle its native
  // collision-query cadence without touching actual bomb physics.
  installArcPreviewPerformance(api);
  // Main-weapon fidelity must be installed on the same canonical context before
  // gameplay can create projectiles; bootstrap's compatibility call is then a no-op.
  installWeaponsFidelity(api, profile);
  // #387: after the damage route is final, add the Roller body-contact response (model, 未確認 units).
  installRollerBodyKnockback(api, profile);
  // PR1188: sourced Roller body-contact knockback on the body-owning client.
  installSuperJumpTargetNotification(api);
  installMuzzleFeedback(api);
  installMinimapDirty(api);
  installWeaponDetailMotion(api, profile);
  installChargerSurface(api);
  // The S3 ShotGuideFrame guide reads the installed projectile motion records, so
  // it installs after main-weapon fidelity and before any aim/HUD consumer runs.
  installShotGuide(api, profile);
  installSelfOcclusion(api);
  // #1097: preserve the composed ordinary muzzle pose while drawing the
  // render-only weapon-class hit layer; install after every pose/muzzle adapter.
  installWeaponHitReaction(api);
  // Aim remains tied to the actual camera ray. No target-dependent auto-turn.
  DEFAULT_SETTINGS.aimAssist = 0; DEFAULT_SETTINGS.aimAssistMouse = false;
  PlayerController.prototype._assistTarget = () => null;
  G.s3 = { patchVersion: 1, referenceVersion: profile.referenceVersion, calibration: profile.calibration, installed: true };
  installed = true;
  installIssue196SpecialChargeCancel(api);
  installSplatGhostReturn(api);
  installTurfCombatGate(api);
  installDualiesNetwork(api);
  installBrellaNetwork(api);
  // Installed after the native special/gear/net wrappers: owns the two Triple
  // Splashdown fists (#912) and their 15F-delayed impact, separate from the player's blast.
  installTripleSlamFists(api, profile);
  // Install after weapon and net owners, so it observes the final public path.
  installSupportGameplay(api);
  installAllSubs(api);
  installAllSpecials(api);
  installObjectDamageCause(api);
  installCatalogueSplashdown(api);
  completeBaseKits(api);
  // Add the 95 official _01/_02 variants only after base kits and sub/special
  // registries are finalized. This creates no additional weapon geometry.
  registerAlternateWeaponKits(api);
  for (const [id, name] of Object.entries(SUB_NAMES)) if (SUB[id]) { Object.assign(SUB[id], {id, name}); SUB_ICONS[id] ||= SUB_ICONS.bomb; }
  for (const [id, name] of Object.entries(SPECIAL_NAMES)) if (SPECIALS[id]) { SPECIALS[id].name = name; SPECIAL_ICONS[id] ||= SPECIAL_ICONS.slam; }
  installCatalogueKitIcons(api);
  installCatalogueLoadout(api);
  // after the gear and catalogue panels: menu layout for 26 stages / 160 weapons
  installMenuLayout(api);
  // Apply the gear workbench outside both the catalogue and menu-navigation
  // decorators. Native selects remain the only loadout/storage authority.
  if (api.Menus) {
    const loadout = api.Menus.prototype._scr_loadout;
    api.Menus.prototype._scr_loadout = function (...args) {
      const screen = loadout.apply(this, args);
      const panel = screen?.el?.querySelector('details.s3-gear');
      if (panel?.ownerDocument?.defaultView) {
        const fields = Array.from(panel.children).filter(el => el.tagName === 'FIELDSET' && !el.classList.contains('s3-catalogue'));
        if (fields.length === 3) {
          const layout = createGearLayout(panel.ownerDocument, { fields });
          panel.insertBefore(layout.root, fields[0]);
          bindGearInteraction(layout, { menus: this, screen, abilityPoints });
        }
      }
      return screen;
    };
  }
  installCatalogueVision(api);
  installCatalogueBeakonJumps(api);
  installCatalogueControls(api);
  installCatalogueNetwork(api, { replaySub, replaySpecial: observeSpecialReplay(api, replaySpecial), replaySplashdown: observeSpecialReplay(api, replaySplashdown) });
  installNativeSprinklerDamage(api);
  installBotPaintDeviceProfile({ G, Actor });
  installSpecialPresentation(api, profile);
  installSpecialModels(api);
  installSpecialVfx(api);
  // Outermost weapon pose layer: per-weapon / per-family offsets over every native and patched hold.
  installWeaponFamilyMotion(api);
  installWeaponHandoffMotion(api);
  // Validate and bind catalogue gameplay only after all supported sub/special
  // slots and alternative weapon identities are registered. Early validation
  // fails even valid source kits because their registry entries do not exist.
  // Retain all previously installed legacy wrappers (this is deliberately last).
  installMainWeaponCatalogRuntime(api, profile);
  // Every weapon-specific flight/activation owner is now installed. Render
  // its exact prediction instead of falling back to the Splat Bomb equation.
  installThrowPrediction(api);
  return api;
}
