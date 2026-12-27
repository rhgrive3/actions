// Keep VM suites that exercise exact owner/view source on the same production
// helper implementations; the VM injects only environment/scene fixtures.
import { createPrior } from '../runtime/match-smooth.mjs';
import { createAimView } from '../runtime/match-aim-view.mjs';
import { restorePacked } from '../runtime/match-bridge.mjs';
import { clearWorkerHud, applyWorkerHudActor, presentWorkerWipeout } from '../runtime/match-worker-hud.mjs';
import { createWorkerAimSettingsDelta, applyWorkerAimSettingsDelta } from '../runtime/match-aim-settings.mjs';
import { applyMatchInsights } from '../runtime/match-insights.mjs';
import { applyWeaponActor, applyWeaponCanopies, applyWeaponShot,
  beginWeaponShots, finishWeaponShots, disposeWeaponPresentation, restoreWeaponRunner } from '../runtime/match-weapon-view.mjs';
// These source VM fixtures do not equip a detached canopy. Its tests use the actual model APIs.
const getWeaponDef = () => { throw Error('Unexpected weapon model in this source-only VM'); };
import { retireWorkerFlyingEffects, restoreFlyingEffects } from '../runtime/match-flying-view.mjs';
import { clearWorkerWorldModels, presentWorkerWorldModels } from '../runtime/match-world-models.mjs';
export const workerOwnerDeps = { createAimView, clearWorkerWorldModels, clearWorkerHud, createWorkerAimSettingsDelta, disposeWeaponPresentation, retireWorkerFlyingEffects };
export const workerStepDeps = { applyWorkerAimSettingsDelta };
export const workerViewDeps = { createPrior, restorePacked, presentWorkerWorldModels, applyWorkerHudActor, presentWorkerWipeout, applyMatchInsights,
 applyWeaponActor, applyWeaponCanopies, applyWeaponShot, beginWeaponShots, finishWeaponShots, restoreWeaponRunner, restoreFlyingEffects, getWeaponDef };
