// Run the production sender and message listener with an isolated clock.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const source = readFileSync(new URL('../runtime/match-simulation.mjs', import.meta.url), 'utf8');
const replyHandlers = source.slice(source.indexOf('function snapshotSpecial('))
  .replace('export function listen()', 'function listen()') + '\nlisten();';
export const senderExports = `
  export { specialGaugeFraction } from './patches/splatoon3/runtime/storm-effects.mjs';
  export { Match } from './inkwave-public/src/game/match.js';
  export { installCustomMatch } from './patches/splatoon3/runtime/custom-match-install.mjs';
  export { readWorkerHudActor } from './patches/splatoon3/runtime/match-worker-hud.mjs';
  export { specialPresentationToken } from './patches/splatoon3/runtime/special-presentation-owner.mjs';
  export { fields, packActor, packFields, dirtyCells, trackShots, wallDropView, workerSpecialSnapshot, takeWorkerBombBirth } from './patches/splatoon3/runtime/match-bridge.mjs';
  export { snapshotWorkerWorldModels } from './patches/splatoon3/runtime/match-world-models.mjs';
  export { packWeaponShot, snapshotWeaponActor, snapshotWeaponCanopies, snapshotWeaponRunner, snapshotWeaponShot } from './patches/splatoon3/runtime/match-weapon-view.mjs';
  export { snapshotFlyingEffects } from './patches/splatoon3/runtime/match-flying-view.mjs';
`;
export function installSender(f, self, events = []) {
  const { G, trackShots } = f;
  const context = { ...f, G, events, self, verify: false, wakes: new Map(), deadline: null,
    beginAtlas() {}, finishAtlas: () => new Float64Array(), resetAtlas() {}, step() {},
    shotId: trackShots(G.projectiles), initialRules: new WeakMap(), bombBirths: new WeakMap() };
  runInNewContext(replyHandlers, context);
  return context;
}
